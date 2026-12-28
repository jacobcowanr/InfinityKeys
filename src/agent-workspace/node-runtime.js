// Finds a Node.js on this computer for engines written in it. InfinityKeys' own runtime is not used: DeepSeek Harness
// refuses to run on it, and a Finder-started app doesn't see the shell's PATH.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const parts = v => String(v).replace(/^v/, '').split('-')[0].split('.').map(n => Number(n) || 0);
const cmp = (a, b) => { const x = parts(a), y = parts(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };
/** The part of npm's version ranges that "engines" uses: >=, ^, exact, spaces and ||. Anything else does not match. */
export function satisfies(version, range = '*') {
  return String(range).split('||').some(alt => alt.trim().split(/\s+/).every(r => {
    const m = /^(>=|<|\^)?v?(\d+(?:\.\d+){0,2})(?:-[\w.]+)?$/.exec(r);
    if (!m) return r === '*' || r === '';
    const c = cmp(version, m[2]);
    return m[1] === '>=' ? c >= 0 : m[1] === '<' ? c < 0 : m[1] === '^' ? c >= 0 && parts(version)[0] === parts(m[2])[0] : c === 0;
  }));
}

/** The folder a program may read as its own install: never the home folder itself or anything above it. */
export function installRoot(file, home = os.homedir()) {
  const up = path.dirname(path.dirname(file)), h = fs.realpathSync(home);
  return up === h || h.startsWith(up.endsWith(path.sep) ? up : up + path.sep) ? path.dirname(file) : up;
}

const known = new Map();
function versionOf(file) {
  if (!known.has(file)) { let v = null; try { v = execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 5000, env: { PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch {} known.set(file, /^v\d+\.\d+\.\d+/.test(v || '') ? v : null); }
  return known.get(file);
}

export function findNode({ range = '>=20', home = os.homedir(), env = process.env } = {}) {
  const exe = process.platform === 'win32' ? 'node.exe' : 'node', dirs = (env.PATH || '').split(path.delimiter).filter(path.isAbsolute);
  dirs.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', path.join(home, '.local/bin'), path.join(home, '.volta/bin'));
  for (const [base, tail] of [['.local/opt', 'bin'], ['.nvm/versions/node', 'bin'], ['.local/share/fnm/node-versions', 'installation/bin']]) {
    let names = []; try { names = fs.readdirSync(path.join(home, base)).sort((a, b) => cmp(b.replace(/^node-/, ''), a.replace(/^node-/, ''))); } catch {}
    dirs.push(...names.map(n => path.join(home, base, n, tail)));
  }
  for (const d of new Set(dirs)) {
    let file; try { file = fs.realpathSync(path.join(d, exe)); } catch { continue; }
    if (path.basename(file) !== exe) continue;   // a version manager's stand-in, not Node itself
    const version = versionOf(file);
    if (version && satisfies(version, range)) return { path: file, version, root: installRoot(file, home) };
  }
  return null;
}
