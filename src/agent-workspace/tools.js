// The only way the built-in agent reaches files or runs anything. The engine's own tools are switched off, so whichever
// engine is used, the same rules apply here: stay in the chosen folder, ask first, and treat every doubt as no.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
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
const idOf = (st) => ({ dev: String(st.dev), ino: String(st.ino) });
const sameId = (a, b) => !!a && !!b && String(a.dev) === String(b.dev) && String(a.ino) === String(b.ino);

/** The filesystem identity of a chosen project folder. */
export function folderIdentity(dir) {
  const real = fs.realpathSync(dir), st = fs.statSync(real, { bigint: true });
  if (!st.isDirectory()) throw new Error('Choose a folder.');
  return { dev: String(st.dev), ino: String(st.ino) };
}

/** Re-check that a saved folder path is still the same real directory the owner chose. */
export function validateFolder(dir, expected, hidden = [], home = os.homedir()) {
  if (!dir) return null;
  if (!expected || !expected.dev || !expected.ino) throw new Error('The project folder must be chosen again.');
  let l; try { l = fs.lstatSync(dir); } catch { throw new Error('The project folder is no longer available. Choose it again.'); }
  if (!l.isDirectory() || l.isSymbolicLink()) throw new Error('The project folder changed. Choose it again.');
  const real = checkFolder(dir, hidden, home);
  if (real !== dir) throw new Error('The project folder changed. Choose it again.');
  const st = fs.statSync(real, { bigint: true });
  if (!st.isDirectory() || String(st.dev) !== String(expected.dev) || String(st.ino) !== String(expected.ino)) throw new Error('The project folder changed. Choose it again.');
  return real;
}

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
export function createToolBroker({ root, rootId = null, policy, ask, hidden = [], sandbox, onUse = () => {}, home = os.homedir() }) {
  const granted = new Set(); let temp = null;
  let pinned = rootId && typeof rootId === 'object' ? { dev: String(rootId.dev), ino: String(rootId.ino) } : null;
  const offered = t => { const p = policy(); return !!root() && (t.kind === 'run' ? p.run === 'ask' && sandbox.commands : ['ask', 'allow'].includes(p[t.kind])); };

  function rootState() {
    const r = root(); if (!r) return null;
    let l; try { l = fs.lstatSync(r); } catch { throw new Refused('The project folder is no longer available. Choose it again.'); }
    if (!l.isDirectory() || l.isSymbolicLink()) throw new Refused('The project folder changed. Choose it again.');
    const real = fs.realpathSync(r);
    if (real !== r) throw new Refused('The project folder changed. Choose it again.');
    const st = fs.statSync(real, { bigint: true });
    if (!st.isDirectory()) throw new Refused('The project folder changed. Choose it again.');
    const id = { dev: String(st.dev), ino: String(st.ino) };
    if (pinned) { if (!sameId(pinned, id)) throw new Refused('The project folder changed. Choose it again.'); }
    else pinned = id;
    return { real, id };
  }

  function locate(p = '.') {
    const state = rootState();
    if (!state) throw new Refused('Choose a project folder first.');
    const base = state.real;
    if (typeof p !== 'string' || p.includes('\0') || p.startsWith('~')) throw new Refused('That path is not valid.');
    const raw = path.resolve(base, p);
    if (!inside(base, raw)) throw new Refused('That path is outside the project folder.');
    const rel = path.relative(base, raw) || '.';
    const parts = rel === '.' ? [] : rel.split(path.sep);
    let cur = base, anchorId = state.id, anchorPath = base, id = parts.length ? null : { ...state.id, dir: true, file: false, nlink: 0, mode: 0o755 }, missing = [];
    for (let i = 0; i < parts.length; i++) {
      cur = path.join(cur, parts[i]);
      let st;
      try { st = fs.lstatSync(cur); } catch (e) {
        if (e.code === 'ENOENT') { missing = parts.slice(i); id = null; break; }
        throw new Refused('That path is not readable.');
      }
      if (st.isSymbolicLink()) throw new Refused('Symbolic links are not followed inside the project folder.');
      const thisId = idOf(st);
      anchorId = thisId; anchorPath = cur;
      if (i < parts.length - 1) {
        if (!st.isDirectory()) throw new Refused('That path is outside the project folder.');
      } else {
        if (!st.isDirectory() && !st.isFile()) throw new Refused('That is not a regular file or folder.');
        id = { ...thisId, dir: st.isDirectory(), file: st.isFile(), nlink: st.nlink, mode: st.mode & 0o777 };
      }
    }
    if (hidden.some(h => inside(realish(h), raw))) throw new Refused('That path is outside the project folder.');
    return { real: raw, rel, id, anchorId, anchorPath, missing };
  }

  function verifyTarget(at) {
    const fresh = locate(at.rel);
    if (fresh.real !== at.real) throw new Refused('That path changed. Choose it again.');
    if (at.id) { if (!fresh.id || !sameId(fresh.id, at.id)) throw new Refused('That path changed. Choose it again.'); }
    else if (fresh.id || !sameId(fresh.anchorId, at.anchorId)) throw new Refused('That path changed. Choose it again.');
    return fresh;
  }
  const stopped = signal => { if (signal?.aborted) throw new Refused('Stopped.'); };
  async function permit(t, target, { preview = '', sensitive = false } = {}, signal) {
    stopped(signal);
    if (t.kind !== 'run' && !sensitive && (policy()[t.kind] === 'allow' || granted.has(t.kind))) { stopped(signal); return; }
    const canRemember = t.kind !== 'run' && !sensitive;
    let answer = 'deny';
    try { answer = await ask({ tool: t.name, kind: t.kind, target, preview: String(preview).slice(0, 8000), sensitive, canRemember, network: t.kind === 'run' && policy().network === 'on' }, signal); } catch {}
    stopped(signal);
    if (!['once', 'chat'].includes(answer)) throw new Refused('The owner did not allow this.');
    if (!offered(t)) throw new Refused('This tool is turned off.');   // switched off while the question was open
    if (answer === 'chat' && canRemember) granted.add(t.kind);
    stopped(signal);
  }
  // O_NOFOLLOW: the file can't be swapped for a link between the check and the read or write.
  const NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
  function readText(file, expected = null) {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | NOFOLLOW | (fs.constants.O_NONBLOCK || 0));
    try {
      const st = fs.fstatSync(fd); if (!st.isFile()) throw new Refused('That is not a file.');
      if (st.nlink > 1) throw new Refused('That file has more than one name, so it is not read or changed here.');
      if (expected && !sameId(idOf(st), expected)) throw new Refused('That path changed. Nothing was read.');
      const buf = Buffer.alloc(Math.min(st.size, READ_MAX)), n = fs.readSync(fd, buf, 0, buf.length, 0), body = buf.subarray(0, n);
      if (body.includes(0)) throw new Refused('That is not a text file.');
      return { text: body.toString('utf8'), cut: st.size > READ_MAX };
    } finally { fs.closeSync(fd); }
  }
  function writeText(at, text) {
    if (Buffer.byteLength(text) > WRITE_MAX) throw new Refused('That is too much text for one file.');
    if (!at || at.rel === '.') throw new Refused('Name a file.');
    if (at.id?.dir) throw new Refused('That path is a folder.');
    if (process.platform === 'darwin' || process.platform === 'win32') {
      throw new Refused('This computer cannot guarantee the destination folder, so nothing was written.');
    }
    const openHeldDir = (target) => {
      let fd;
      try { fd = fs.openSync(target, fs.constants.O_RDONLY | NOFOLLOW | (fs.constants.O_DIRECTORY || 0)); }
      catch { throw new Refused('This computer cannot guarantee the destination folder, so nothing was written.'); }
      try {
        const st = fs.fstatSync(fd);
        if (!st.isDirectory()) throw new Refused('That path changed. Nothing was written.');
        return { fd, st };
      } catch (e) { try { fs.closeSync(fd); } catch {}; throw e; }
    };
    let fresh = verifyTarget(at);
    // Make missing parent folders only after approval, each step held through a directory fd under /proc/self/fd.
    if (fresh.missing.length > 1) {
      let dirFd = null;
      try {
        const anchor = openHeldDir(fresh.anchorPath);
        dirFd = anchor.fd;
        if (!sameId(idOf(anchor.st), fresh.anchorId)) throw new Refused('That path changed. Nothing was written.');
        try { if (!fs.statSync(`/proc/self/fd/${dirFd}`).isDirectory()) throw new Error('not a directory'); }
        catch { throw new Refused('This computer cannot guarantee the destination folder, so nothing was written.'); }
        for (const part of fresh.missing.slice(0, -1)) {
          const held = `/proc/self/fd/${dirFd}/${part}`;
          try { fs.mkdirSync(held, { mode: 0o755 }); } catch (e) { if (e.code !== 'EEXIST') throw new Refused('The folder could not be created.'); }
          let ls; try { ls = fs.lstatSync(held); } catch { throw new Refused('That path changed. Nothing was written.'); }
          if (!ls.isDirectory() || ls.isSymbolicLink()) throw new Refused('That path changed. Nothing was written.');
          const next = openHeldDir(held);
          try { if (!sameId(idOf(next.st), idOf(ls))) throw new Refused('That path changed. Nothing was written.'); }
          catch (e) { try { fs.closeSync(next.fd); } catch {}; throw e; }
          try { fs.closeSync(dirFd); } catch {}
          dirFd = next.fd;
        }
        fresh = locate(at.rel);
        if (fresh.real !== at.real || (at.id ? (!fresh.id || !sameId(fresh.id, at.id)) : !!fresh.id)) throw new Refused('That path changed. Nothing was written.');
      } finally { if (dirFd != null) try { fs.closeSync(dirFd); } catch {} }
    }
    const parentPath = path.dirname(at.real);
    let parentSt; try { parentSt = fs.lstatSync(parentPath); } catch { throw new Refused('That path changed. Nothing was written.'); }
    if (!parentSt.isDirectory() || parentSt.isSymbolicLink()) throw new Refused('That path changed. Nothing was written.');
    const parentId = idOf(parentSt), mode = at.id?.mode ?? 0o644;
    const tmpName = `.${path.basename(at.real)}.ik-${crypto.randomBytes(8).toString('hex')}.tmp`;
    let fd = null, parentFd = null, tmpHeld = null, made = false, renamed = false;
    try {
      if (process.platform === 'darwin' || process.platform === 'win32') {
        throw new Refused('This computer cannot guarantee the destination folder, so nothing was written.');
      }
      try { parentFd = fs.openSync(parentPath, fs.constants.O_RDONLY | NOFOLLOW | (fs.constants.O_DIRECTORY || 0)); }
      catch { throw new Refused('That path changed. Nothing was written.'); }
      const held = fs.fstatSync(parentFd);
      if (!held.isDirectory() || !sameId(idOf(held), parentId)) throw new Refused('That path changed. Nothing was written.');
      const dirFdPath = `/proc/self/fd/${parentFd}`;
      try { if (!fs.statSync(dirFdPath).isDirectory()) throw new Error('not a directory'); }
      catch { throw new Refused('This computer cannot guarantee the destination folder, so nothing was written.'); }
      tmpHeld = path.join(dirFdPath, tmpName);
      const destHeld = path.join(dirFdPath, path.basename(at.real));
      fd = fs.openSync(tmpHeld, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW, mode);
      made = true;
      try { fs.writeFileSync(fd, text); } finally { fs.closeSync(fd); fd = null; }
      const heldAgain = fs.fstatSync(parentFd);
      if (!heldAgain.isDirectory() || !sameId(idOf(heldAgain), parentId)) throw new Refused('That path changed. Nothing was written.');
      if (at.id) {
        let tst; try { tst = fs.lstatSync(destHeld); } catch { throw new Refused('That path changed. Nothing was written.'); }
        if (tst.isSymbolicLink() || !sameId(idOf(tst), at.id)) throw new Refused('That path changed. Nothing was written.');
      } else {
        let existsNow = true; try { fs.lstatSync(destHeld); } catch (e) { if (e.code === 'ENOENT') existsNow = false; }
        if (existsNow) throw new Refused('That path changed. Nothing was written.');
      }
      fs.renameSync(tmpHeld, destHeld); renamed = true;
    } finally {
      if (fd != null) try { fs.closeSync(fd); } catch {}
      if (!renamed && made && tmpHeld && parentFd != null) try { fs.unlinkSync(tmpHeld); } catch {}
      if (parentFd != null) try { fs.closeSync(parentFd); } catch {}
    }
  }
  function* walk(dir, left = { n: WALK_MAX }) {
    try { const ds = fs.lstatSync(dir); if (!ds.isDirectory() || ds.isSymbolicLink()) return; } catch { return; }
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (left.n-- <= 0) return;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) yield* walk(f, left); } else if (e.isFile()) yield f;
    }
  }
  const lines = (mark, text) => text.split('\n').map(l => `${mark} ${l}`).join('\n');

  function run(command, signal) {
    stopped(signal);
    temp ||= fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-agent-run-')));
    const base = rootState()?.real; if (!base) throw new Refused('Choose a project folder first.');
    const w = wrapCommand({ command, root: base, temp, hidden, home, network: policy().network === 'on' });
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
      const at = locate(a.path); await permit(t, at.rel, {}, signal); stopped(signal);
      const fresh = verifyTarget(at);
      if (!fresh.id?.dir) throw new Refused('That is not a folder.');
      let st; try { st = fs.lstatSync(fresh.real); } catch { throw new Refused('That path changed.'); }
      if (!st.isDirectory() || st.isSymbolicLink() || !sameId(idOf(st), fresh.id)) throw new Refused('That path changed.');
      const list = fs.readdirSync(fresh.real, { withFileTypes: true }).map(e => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
      return list.slice(0, 500).join('\n') + (list.length > 500 ? `\n[${list.length - 500} more]` : '') || '(empty)';
    },
    async read_file(t, a, signal) {
      const at = locate(a.path); await permit(t, at.rel, { sensitive: isSensitive(at.rel) || isSensitive(a.path) }, signal); stopped(signal);
      const fresh = verifyTarget(at);
      if (!fresh.id?.file) throw new Refused('That is not a file.');
      const r = readText(fresh.real, fresh.id); return r.text + (r.cut ? '\n[file cut here]' : '');
    },
    async search_files(t, a, signal) {
      if (typeof a.query !== 'string' || !a.query) throw new Refused('Say what to look for.');
      const at = locate(a.path); await permit(t, at.rel, { preview: a.query }, signal); stopped(signal);
      const fresh = verifyTarget(at);
      const base = rootState().real, hits = [];
      for (const f of walk(fresh.real)) {
        stopped(signal);
        const rel = path.relative(base, f); if (isSensitive(rel) || hits.length >= 200) continue;
        let text; try { text = readText(f).text; } catch { continue; }
        text.split('\n').forEach((l, i) => { if (hits.length < 200 && l.includes(a.query)) hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 200)}`); });
      }
      return hits.join('\n') || 'No matches.';
    },
    async write_file(t, a, signal) {
      if (typeof a.content !== 'string') throw new Refused('Give the content as text.');
      const at = locate(a.path); if (at.rel === '.') throw new Refused('Name a file.');
      const old = at.id ? readText(at.real, at.id).text : null;
      const preview = old === null ? lines('+', a.content) : `${lines('-', old.slice(0, 3000))}\n${lines('+', a.content.slice(0, 5000))}`;
      const clipped = (old && old.length > 3000) || a.content.length > 5000;
      let shown = clipped ? `${preview}\n[preview truncated]` : preview;
      if (shown.length > 8000) shown = `${shown.slice(0, 7970)}\n[preview truncated]`;
      await permit(t, at.rel, { sensitive: isSensitive(at.rel) || isSensitive(a.path), preview: shown }, signal); stopped(signal);
      writeText(at, a.content); return `Saved ${at.rel}.`;
    },
    async edit_file(t, a, signal) {
      if (typeof a.old_text !== 'string' || !a.old_text || typeof a.new_text !== 'string') throw new Refused('Give the text to replace and its replacement.');
      const at = locate(a.path), sensitive = isSensitive(at.rel) || isSensitive(a.path);
      if (!at.id?.file) throw new Refused('That is not a file.');
      let preview = `${lines('-', a.old_text)}\n${lines('+', a.new_text)}`;
      if (preview.length > 8000) preview = `${preview.slice(0, 7970)}\n[preview truncated]`;
      await permit(t, at.rel, { sensitive, preview }, signal); stopped(signal);
      const fresh = verifyTarget(at);
      const { text, cut } = readText(fresh.real, fresh.id), parts = text.split(a.old_text);
      if (cut) throw new Refused('That file is too large to edit here.');
      if (parts.length !== 2) throw new Refused(parts.length < 2 ? 'old_text was not found.' : 'old_text appears more than once. Include more of the surrounding text.');
      writeText(fresh, parts.join(a.new_text)); return `Edited ${at.rel}.`;
    },
    async run_command(t, a, signal) {
      if (typeof a.command !== 'string' || !a.command.trim() || a.command.includes('\0')) throw new Refused('Give a command.');
      await permit(t, a.command, {}, signal); stopped(signal);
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
