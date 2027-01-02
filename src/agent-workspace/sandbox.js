// Operating-system confinement for the agent engine and for the commands it asks to run. Only controls the system
// enforces count: where a boundary can't be enforced here, sandboxSupport() says so and the feature is not offered.
//   macOS    Seatbelt (sandbox-exec): files, programs and network ports.
//   Linux    bubblewrap (bwrap), when installed: files and network on or off, but not single ports, so commands only.
//   Windows  nothing usable without an administrator, so neither.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SEATBELT = '/usr/bin/sandbox-exec', BWRAP = ['/usr/bin/bwrap', '/usr/local/bin/bwrap', '/bin/bwrap'];

/** { harness, commands, network (can the network be cut), how }. */
export function sandboxSupport({ platform = process.platform, exists = fs.existsSync } = {}) {
  if (platform === 'darwin' && exists(SEATBELT)) return { harness: true, commands: true, network: true, how: 'macOS Seatbelt' };
  if (platform === 'linux' && BWRAP.some(f => exists(f))) return { harness: false, commands: true, network: true, how: 'bubblewrap' };
  return { harness: false, commands: false, network: false, how: '' };
}

/** The real location of a path, so a rule about /var also covers /private/var. A missing tail is kept as written. */
export function realish(p) {
  const abs = path.resolve(p), tail = [];
  for (let at = abs; ;) {
    try { return path.join(fs.realpathSync(at), ...tail); } catch { const up = path.dirname(at); if (up === at) return abs; tail.unshift(path.basename(at)); at = up; }
  }
}
const q = JSON.stringify, under = list => list.map(p => `(subpath ${q(p)})`).join(' ');
// The Keychain is reached through these services, not through files.
const NO_KEYCHAIN = '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.secd"))';
const DEVICES = '(literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper") (subpath "/dev/fd")';
// Linux: only the standard system runtime is mounted read-only; the host root is never mounted wholesale.
const LINUX_SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/lib32', '/etc'];
// Installed programs people keep in the home folder. Read-only, and never a folder that holds sign-ins.
const TOOLCHAINS = ['.nvm/versions', '.volta/tools', '.cargo/bin', '.rustup/toolchains', '.pyenv/versions', '.local/bin', '.local/opt', '.bun/bin', '.deno/bin'];

/**
 * The agent engine (a Node program): it reads its own install, reads and writes its runtime folder, talks to the given
 * local ports, and starts no other program. In Seatbelt the last matching rule wins, so the denials come first.
 */
const OS_READ = ['/System', '/usr', '/Library/Apple', '/private/etc', '/private/var/db/timezone', '/private/var/db/dyld'];
export function wrapHarness({ program, args = [], readable = [], runtime, hidden = [], ports = [], home = os.homedir() }) {
  const run = realish(runtime), exe = realish(program);
  const readAllow = [...OS_READ, ...readable, run].map(realish);
  const profile = ['(version 1)', '(allow default)',
    '(deny file-read*)',
    `(allow file-read* (literal "/") ${under(readAllow)} ${DEVICES} (literal "/dev/urandom") (literal "/dev/random") (literal ${q(exe)}))`,
    '(allow file-read-metadata)',
    `(deny file-write*)`, `(allow file-write* ${under([run])} ${DEVICES})`,
    hidden.length ? `(deny file-read* file-write* ${under(hidden.map(realish))})` : '',
    '(deny process-exec*)', `(allow process-exec (literal ${q(exe)}))`,
    '(deny network*)', ports.length ? `(allow network-outbound ${ports.map(p => `(remote ip "localhost:${Number(p)}")`).join(' ')})` : '', NO_KEYCHAIN].filter(Boolean).join('\n');
  return { cmd: SEATBELT, args: ['-p', profile, exe, ...args] };
}

/** One shell command: it changes only the chosen folder and its temp folder, can't read the home folder or anything hidden, and is offline unless allowed. */
export function wrapCommand({ command, root, temp, hidden = [], home = os.homedir(), network = false }, { platform = process.platform } = {}) {
  if (platform === 'linux') return { cmd: 'bwrap', args: ['--unshare-all', ...(network ? ['--share-net'] : []), '--die-with-parent', '--new-session',
    ...LINUX_SYSTEM_DIRS.flatMap(p => ['--ro-bind-try', p, p]),
    '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--tmpfs', '/run', ...(network ? ['--ro-bind-try', '/run/systemd/resolve', '/run/systemd/resolve'] : []),
    '--tmpfs', home, '--bind', root, root, '--bind', temp, temp, ...hidden.flatMap(h => ['--tmpfs', h]), '--chdir', root, '/bin/sh', '-c', command] };
  if (platform !== 'darwin') throw new Error('Commands can\'t be confined on this computer.');
  const h = realish(home), dirs = [realish(root), realish(temp)];
  const profile = ['(version 1)', '(allow default)', `(deny file-read* ${under([h, '/Volumes'])})`, '(allow file-read-metadata)',
    `(allow file-read* ${under([...TOOLCHAINS.map(t => path.join(h, t)), ...dirs])})`,
    '(deny file-write*)', `(allow file-write* ${under(dirs)} ${DEVICES})`,
    hidden.length ? `(deny file-read* file-write* ${under(hidden.map(realish))})` : '',
    network ? '' : '(deny network*)', NO_KEYCHAIN].filter(Boolean).join('\n');
  return { cmd: SEATBELT, args: ['-p', profile, '/bin/sh', '-c', command] };
}
