// The only way the built-in agent reaches files or runs anything. The engine's own tools are switched off, so whichever
// engine is used, the same rules apply here: stay in the chosen folder, ask first, and treat every doubt as no.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realish, wrapCommand } from './sandbox.js';

const READ_MAX = 200 * 1024, WRITE_MAX = 1024 * 1024, OUT_MAX = 100 * 1024, RUN_MS = 120_000, WALK_MAX = 5000;
const SKIP = new Set(['node_modules', '.git', '.hg', '.svn', 'dist', 'build', '.venv', '__pycache__']);
// Files that usually hold secrets, or that something else runs on its own (Git hooks).
const SENSITIVE = /(^|\/)(\.env(\.[^/]*)?|[^/]*\.(pem|key|p12|pfx|jks|keychain(-db)?|kdbx)|id_(rsa|dsa|ecdsa|ed25519)[^/]*|\.(npmrc|netrc|pypirc|pgpass|git-credentials)|credentials(\.[^/]*)?|secrets?(\.[^/]*)?)$|(^|\/)\.(git|ssh|aws|gnupg|kube|docker)(\/|$)/i;
export const isSensitive = rel => SENSITIVE.test(rel.split(path.sep).join('/'));

const str = description => ({ type: 'string', description });
const tool = (name, kind, description, properties, required = Object.keys(properties)) => ({ name, kind, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } });
export const TOOLS = [
  tool('list_files', 'read', 'List the files and folders in a folder of the project.', { path: str('Folder, relative to the project folder. "." is the project folder.') }, []),
  tool('read_file', 'read', 'Read a text file in the project.', { path: str('File, relative to the project folder.') }),
  tool('search_files', 'read', 'Find text in the project\'s files. Returns file:line matches.', { query: str('Exact text to look for.'), path: str('Folder to search in. Defaults to the whole project.') }, ['query']),
  tool('write_file', 'write', 'Create or replace a text file in the project.', { path: str('File, relative to the project folder.'), content: str('The whole new content.') }),
  tool('edit_file', 'write', 'Replace one piece of text in a file. old_text must appear exactly once.', { path: str('File, relative to the project folder.'), old_text: str('Text to replace.'), new_text: str('Replacement.') }),
  tool('run_command', 'run', 'Run a shell command in the project folder. It can change only the project folder, and is offline unless the owner allowed the network.', { command: str('The command.') }),
];

const inside = (dir, p) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
class Refused extends Error {}

/** The folder's real path, or throws. hidden: folders the agent must never reach (the vault, app data). */
export function checkFolder(dir, hidden = [], home = os.homedir()) {
  const real = fs.realpathSync(dir);
  if (!fs.statSync(real).isDirectory()) throw new Error('Choose a folder.');
  const h = realish(home);
  if (inside(real, h)) throw new Error('Your home folder and the folders above it can\'t be used. Choose a project folder.');
  for (const x of hidden.map(realish)) if (inside(real, x) || inside(x, real)) throw new Error('That folder contains or belongs to InfinityKeys data, so it can\'t be used.');
  return real;
}

/**
 * root(): the chosen folder or null. policy(): { read, write: 'off'|'ask'|'allow', run: 'off'|'ask', network: 'off'|'on' }.
 * ask({ tool, kind, target, preview, sensitive, canRemember, network }, signal) → 'once' | 'chat' | 'deny'.
 */
export function createToolBroker({ root, policy, ask, hidden = [], sandbox, onUse = () => {}, home = os.homedir() }) {
  const granted = new Set(); let temp = null;
  const offered = t => { const p = policy(); return !!root() && (t.kind === 'run' ? p.run === 'ask' && sandbox.commands : ['ask', 'allow'].includes(p[t.kind])); };

  function locate(p = '.') {
    const base = realish(root());
    if (typeof p !== 'string' || p.includes('\0') || p.startsWith('~')) throw new Refused('That path is not valid.');
    const real = realish(path.resolve(base, p));
    if (!inside(base, real) || hidden.some(h => inside(realish(h), real))) throw new Refused('That path is outside the project folder.');
    return { real, rel: path.relative(base, real) || '.' };
  }
  async function permit(t, target, { preview = '', sensitive = false } = {}, signal) {
    if (t.kind !== 'run' && !sensitive && (policy()[t.kind] === 'allow' || granted.has(t.kind))) return;
    const canRemember = t.kind !== 'run' && !sensitive;
    let answer = 'deny';
    try { answer = await ask({ tool: t.name, kind: t.kind, target, preview: String(preview).slice(0, 8000), sensitive, canRemember, network: t.kind === 'run' && policy().network === 'on' }, signal); } catch {}
    if (signal?.aborted) throw new Refused('Stopped.');
    if (!['once', 'chat'].includes(answer)) throw new Refused('The owner did not allow this.');
    if (!offered(t)) throw new Refused('This tool is turned off.');   // switched off while the question was open
    if (answer === 'chat' && canRemember) granted.add(t.kind);
  }
  // O_NOFOLLOW: the file can't be swapped for a link between the check and the read or write.
  const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
  function readText(file) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW | (fs.constants.O_NONBLOCK || 0));
    try {
      const st = fs.fstatSync(fd); if (!st.isFile()) throw new Refused('That is not a file.');
      const buf = Buffer.alloc(Math.min(st.size, READ_MAX)), n = fs.readSync(fd, buf, 0, buf.length, 0), body = buf.subarray(0, n);
      if (body.includes(0)) throw new Refused('That is not a text file.');
      return { text: body.toString('utf8'), cut: st.size > READ_MAX };
    } finally { fs.closeSync(fd); }
  }
  function writeText(at, text) {
    if (Buffer.byteLength(text) > WRITE_MAX) throw new Refused('That is too much text for one file.');
    fs.mkdirSync(path.dirname(at.real), { recursive: true });
    const again = locate(at.rel); if (again.real !== at.real) throw new Refused('That path changed. Nothing was written.');
    const fd = fs.openSync(at.real, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | NOFOLLOW, 0o644);
    try { fs.writeFileSync(fd, text); } finally { fs.closeSync(fd); }
  }
  function* walk(dir, left = { n: WALK_MAX }) {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (left.n-- <= 0) return;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(f, left); } else if (e.isFile()) yield f;
    }
  }
  const lines = (mark, text) => text.split('\n').map(l => `${mark} ${l}`).join('\n');

  function run(command, signal) {
    temp ||= fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-agent-run-')));
    const base = realish(root()), w = wrapCommand({ command, root: base, temp, hidden, home, network: policy().network === 'on' });
    return new Promise(resolve => {
      const child = spawn(w.cmd, w.args, { cwd: base, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: `/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${path.dirname(process.execPath)}`, HOME: temp, TMPDIR: temp, LANG: process.env.LANG || 'en_US.UTF-8' } });
      let out = '', cut = false, why = '', over = false;
      const add = d => { if (out.length < OUT_MAX) out += d; else cut = true; };
      const kill = reason => { why ||= reason; try { process.kill(-child.pid, 'SIGKILL'); } catch {} };
      const timer = setTimeout(() => kill(`Stopped after ${RUN_MS / 1000} seconds.`), RUN_MS), stop = () => kill('Stopped.');
      const end = (ok, note) => { if (over) return; over = true; clearTimeout(timer); signal?.removeEventListener('abort', stop); kill(''); resolve({ ok, text: `${out.slice(0, OUT_MAX)}${cut ? '\n[output cut]' : ''}${note ? `\n${note}` : ''}`.trim() || '(no output)' }); };
      child.stdout.on('data', add); child.stderr.on('data', add);
      child.on('error', e => end(false, `The command could not start (${e.code || 'error'}).`));
      // 'exit', not 'close': something left in the background keeps the pipes open, and is stopped here.
      child.on('exit', code => setTimeout(() => end(!why && code === 0, why || (code ? `Exit code ${code}.` : '')), 20));
      if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
    });
  }

  const actions = {
    async list_files(t, a, signal) {
      const at = locate(a.path); await permit(t, at.rel, {}, signal);
      const list = fs.readdirSync(at.real, { withFileTypes: true }).map(e => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
      return list.slice(0, 500).join('\n') + (list.length > 500 ? `\n[${list.length - 500} more]` : '') || '(empty)';
    },
    async read_file(t, a, signal) {
      const at = locate(a.path); await permit(t, at.rel, { sensitive: isSensitive(at.rel) || isSensitive(a.path) }, signal);
      const r = readText(at.real); return r.text + (r.cut ? '\n[file cut here]' : '');
    },
    async search_files(t, a, signal) {
      if (typeof a.query !== 'string' || !a.query) throw new Refused('Say what to look for.');
      const at = locate(a.path); await permit(t, at.rel, { preview: a.query }, signal);
      const base = realish(root()), hits = [];
      for (const f of walk(at.real)) {
        const rel = path.relative(base, f); if (isSensitive(rel) || hits.length >= 200) continue;
        let text; try { text = readText(f).text; } catch { continue; }
        text.split('\n').forEach((l, i) => { if (hits.length < 200 && l.includes(a.query)) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 200)}`); });
      }
      return hits.join('\n') || 'No matches.';
    },
    async write_file(t, a, signal) {
      if (typeof a.content !== 'string') throw new Refused('Give the content as text.');
      const at = locate(a.path); if (at.rel === '.') throw new Refused('Name a file.');
      const old = fs.existsSync(at.real) ? readText(at.real).text : null;
      await permit(t, at.rel, { sensitive: isSensitive(at.rel) || isSensitive(a.path), preview: old === null ? lines('+', a.content) : `${lines('-', old.slice(0, 3000))}\n${lines('+', a.content.slice(0, 5000))}` }, signal);
      writeText(at, a.content); return `Saved ${at.rel}.`;
    },
    async edit_file(t, a, signal) {
      if (typeof a.old_text !== 'string' || !a.old_text || typeof a.new_text !== 'string') throw new Refused('Give the text to replace and its replacement.');
      const at = locate(a.path), sensitive = isSensitive(at.rel) || isSensitive(a.path);
      await permit(t, at.rel, { sensitive, preview: `${lines('-', a.old_text)}\n${lines('+', a.new_text)}` }, signal);
      const { text, cut } = readText(at.real), parts = text.split(a.old_text);
      if (cut) throw new Refused('That file is too large to edit here.');
      if (parts.length !== 2) throw new Refused(parts.length < 2 ? 'old_text was not found.' : 'old_text appears more than once. Include more of the surrounding text.');
      writeText(at, parts.join(a.new_text)); return `Edited ${at.rel}.`;
    },
    async run_command(t, a, signal) {
      if (typeof a.command !== 'string' || !a.command.trim() || a.command.includes('\0')) throw new Refused('Give a command.');
      await permit(t, a.command, {}, signal);
      return run(a.command, signal);
    },
  };

  return {
    definitions: () => TOOLS.filter(offered),
    async call(name, args = {}, { signal } = {}) {
      const t = TOOLS.find(x => x.name === name); let r;
      try {
        if (!t || !offered(t)) throw new Refused('This tool is turned off.');
        const out = await actions[name](t, args && typeof args === 'object' ? args : {}, signal);
        r = typeof out === 'string' ? { ok: true, text: out } : out;
      } catch (e) { r = { ok: false, text: e instanceof Refused ? e.message : `That did not work (${e.code || 'error'}).` }; }
      try { onUse({ tool: t ? name : 'unknown', kind: t?.kind || null, ok: r.ok }); } catch {}
      return r;
    },
    /** Take back everything allowed "for this chat". */
    forget() { granted.clear(); },
    dispose() { granted.clear(); if (temp) try { fs.rmSync(temp, { recursive: true, force: true }); } catch {} temp = null; }
  };
}
