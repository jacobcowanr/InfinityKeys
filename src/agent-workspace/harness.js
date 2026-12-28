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
  let j; try { if (fs.statSync(file).size > 65536) throw 0; j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error(`That folder has no readable ${HARNESS_FILE}.`); }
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

/** Every harness this computer can use. custom: folders the owner added; one that can't be read is listed with its error. */
export function createHarnesses({ custom = [] } = {}) {
  const all = [chatAdapter(), dshAdapter()], broken = [];
  for (const folder of custom) {
    try { const a = readCustomHarness(folder); if (!all.some(x => x.id === a.id)) all.push(a); } catch (e) { broken.push({ folder, error: e.message }); }
  }
  return { list: () => [...all], broken, get: id => all.find(a => a.id === id) || null };
}
