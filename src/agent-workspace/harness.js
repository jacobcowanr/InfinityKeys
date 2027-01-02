// The agent engine ("harness") behind the Agent Workspace, as one small versioned interface. InfinityKeys keeps the
// keys, the model choice, spending limits, tools, permissions and history; a harness only turns a message into model
// requests, tool requests and an answer. See docs/agent-harness-adapters.md.
//
//   adapter = {
//     api: 1, id, name,
//     capabilities: { streaming, tools, images },     streaming: false = InfinityKeys shows live text from its own gateway
//     check(ctx)  -> { state: 'ready' | 'missing' | 'unsupported', code, version, detail }   no side effects
//     start(ctx)  -> session
//   }
//   ctx = { gatewayUrl, key, broker, runtimeDir, hidden, sandbox }
//     key works only on gatewayUrl, only while a turn is running, and is replaced on every start. The model named in a
//     request is ignored: the gateway uses the owner's pick. broker is the only way to files and commands.
//   session = {
//     alive, capabilities,
//     prompt({ history, text, images, system, emit, signal }) -> { text, stopped }
//       emit({ type: 'text', text }) and emit({ type: 'note', code }); throws HarnessError(code, message)
//     stop()
//   }
import fs from 'node:fs';
import path from 'node:path';
import { chatAdapter } from './adapters/chat.js';
import { acpAdapter } from './adapters/acp.js';
import { dshAdapter } from './adapters/dsh.js';
import { findNode } from './node-runtime.js';

export { HarnessError } from './harness-error.js';
export const HARNESS_API = 1;
export const HARNESS_FILE = 'infinitykeys-harness.json';
const FILL = { gateway: c => c.gatewayUrl, key: c => c.key, home: c => c.runtimeDir };
// Variables that make a runtime load other code, or that would undo the isolation.
const BAD_ENV = /^(NODE_|ELECTRON_|DYLD_|LD_|PATH$|HOME$|TMPDIR$|INFINITYKEYS_)/i;

/** Reads and checks <folder>/infinitykeys-harness.json. Returns an adapter, or throws with the reason. */
export function readCustomHarness(folder) {
  const dir = fs.realpathSync(folder), file = path.join(dir, HARNESS_FILE);
  let j;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > 65536) throw 0;
      const buf = Buffer.alloc(st.size), n = fs.readSync(fd, buf, 0, buf.length, 0);
      j = JSON.parse(buf.subarray(0, n).toString('utf8'));
    } finally { fs.closeSync(fd); }
  } catch { throw new Error(`That folder has no readable ${HARNESS_FILE}.`); }
  const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\0-\x1f]/.test(v);
  if (j?.apiVersion !== HARNESS_API) throw new Error(`This harness needs interface version ${j?.apiVersion}. InfinityKeys supports version ${HARNESS_API}.`);
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(j.id || '') || !text(j.name, 60)) throw new Error('The harness file needs a valid id and name.');
  if (j.protocol !== 'acp') throw new Error('The harness must use the "acp" protocol.');
  if (!Array.isArray(j.command) || !j.command.length || j.command.length > 32 || !j.command.every(c => text(c, 1000))) throw new Error('The harness file needs a command, as a list.');
  const env = j.env ?? {};
  if (typeof env !== 'object' || Array.isArray(env)) throw new Error('env must be a list of names and values.');
  for (const [k, v] of Object.entries(env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) || BAD_ENV.test(k) || typeof v !== 'string') throw new Error(`The harness can't set ${String(k).slice(0, 40)}.`);
    for (const m of v.matchAll(/\$\{([^}]*)\}/g)) if (!Object.hasOwn(FILL, m[1])) throw new Error(`Unknown placeholder \${${m[1].slice(0, 20)}}.`);
  }
  const [program, ...args] = j.command;
  return acpAdapter({ id: `custom-${j.id}`, name: j.name, version: text(j.version, 40) ? j.version : null, folder: dir,
    locate() {
      if (program === 'node') { const n = findNode(); return n ? { program: n.path, args, readable: [n.root, dir] } : { missing: 'node' }; }
      const p = path.resolve(dir, program);
      return fs.existsSync(p) ? { program: fs.realpathSync(p), args, readable: [dir] } : { missing: 'program' };
    },
    // A script path is meant relative to the folder, but the engine runs in its own temporary folder.
    prepare: (ctx, at) => ({ args: at.args.map(a => { const f = path.join(dir, a); return !a.startsWith('-') && f.startsWith(dir + path.sep) && fs.existsSync(f) ? f : a; }),
      env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v.replace(/\$\{([^}]*)\}/g, (_m, n) => FILL[n](ctx))])) }),
  });
}

const registered = new Map();   // custom harness real folder -> id it registered with

/** Every harness this computer can use. custom: folders the owner added; one that can't be read, changed its id or duplicates an id is listed with its error. */
export function createHarnesses({ custom = [] } = {}) {
  const all = [chatAdapter(), dshAdapter()], broken = [], customAdapters = [];
  const duplicate = 'An agent engine with that id is already added.';
  const changed = 'This agent engine changed its id after it was added. Remove and add it again to use the new id.';
  const listed = new Set();
  for (const folder of custom) { try { listed.add(fs.realpathSync(folder)); } catch { listed.add(path.resolve(folder)); } }
  for (const folder of [...registered.keys()]) if (!listed.has(folder)) registered.delete(folder);
  const reserved = new Map();
  for (const [folder, id] of registered) if (!reserved.has(id)) reserved.set(id, folder);
  for (const folder of custom) {
    try {
      const a = readCustomHarness(folder);
      if (all.some(x => x.id === a.id)) { broken.push({ folder, error: duplicate }); continue; }
      const bound = registered.get(a.folder);
      if (bound && bound !== a.id) { broken.push({ folder, error: changed }); continue; }
      const owner = reserved.get(a.id);
      if (owner && owner !== a.folder) { broken.push({ folder, error: duplicate }); continue; }
      customAdapters.push({ folder, adapter: a });
    } catch (e) { broken.push({ folder, error: e.message }); }
  }
  // An id registered to one folder must not let another folder claim it, even if the first manifest changed.
  // Duplicate ids among newly seen folders resolve to none of them rather than whichever sorts first.
  const counts = new Map();
  for (const { adapter } of customAdapters) counts.set(adapter.id, (counts.get(adapter.id) || 0) + 1);
  for (const { folder, adapter } of customAdapters) {
    if (counts.get(adapter.id) > 1) broken.push({ folder, error: duplicate });
    else { all.push(adapter); if (!registered.has(adapter.folder)) registered.set(adapter.folder, adapter.id); }
  }
  return { list: () => [...all], broken, get: id => all.find(a => a.id === id) || null };
}
