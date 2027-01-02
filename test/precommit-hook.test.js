// The commit check has to sit where git looks for it, and say what it didn't check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempHome } from './helpers.js';

tempHome();
const { installHook, scanStaged } = await import('../src/core/hooks.js');
const cliPath = path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js');
const KEY = 'gsk_fakeFakeFakeFakeFakeFake0000000000000000000000000';
const skip = process.platform === 'win32';
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-hook-')));
const env = { ...process.env, HOME: root, GIT_CONFIG_GLOBAL: path.join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
const git = (cwd, ...a) => spawnSync('git', a, { cwd, env, encoding: 'utf8' });
function repo(name) { const d = path.join(root, name); fs.mkdirSync(d); git(d, 'init', '-q', '-b', 'main'); git(d, 'commit', '-q', '--allow-empty', '-m', 'first'); return d; }
const install = (dir, more = {}) => {
  const old = { ...process.env }; Object.assign(process.env, { HOME: root, GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: '1' });
  try { return installHook(dir, { nodeCmd: `"${process.execPath}"`, cliPath, ...more }); } finally { process.env = old; }
};
const commitKey = dir => { fs.writeFileSync(path.join(dir, 'leak.env'), `GROQ_API_KEY=${KEY}\n`); git(dir, 'add', 'leak.env'); return git(dir, 'commit', '-m', 'x'); };

test('a commit with a key is stopped in a normal repository, a linked worktree, and with core.hooksPath', { skip }, () => {
  const plain = repo('plain'); install(plain);
  const main = repo('main'); const linked = path.join(root, 'linked'); git(main, 'worktree', 'add', '-q', linked); install(linked);
  const tilde = repo('tilde'); git(tilde, 'config', 'core.hooksPath', '~/githooks'); install(tilde);
  const relative = repo('relative'); git(relative, 'config', 'core.hooksPath', 'my-hooks'); install(relative);
  for (const dir of [plain, linked, tilde, relative]) {
    const r = commitKey(dir);
    assert.notEqual(r.status, 0, `${dir} let the key through`); assert.match(r.stderr, /contains API keys/, dir);
  }
  assert.ok(!fs.existsSync(path.join(tilde, '~')), 'no folder called ~ in the project');
});

test('when the app is gone, the hook says so and what to do', { skip }, () => {
  const dir = repo('gone'); const file = install(dir, { nodeCmd: '"/nowhere/InfinityKeys"', cliPath: '/nowhere/src/cli/infinitykeys.js' });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a'); git(dir, 'add', 'a.txt');
  const r = git(dir, 'commit', '-m', 'x');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /InfinityKeys was moved or removed/); assert.match(r.stderr, /--no-verify/); assert.ok(r.stderr.includes(file), r.stderr);
  assert.doesNotMatch(r.stderr, /not found|No such file/);
});

test('UTF-16 files are checked, and large text files that are not checked are named', { skip }, () => {
  const dir = repo('sizes'); const text = `GROQ_API_KEY=${KEY}\n`;
  fs.writeFileSync(path.join(dir, 'le.env'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]));
  fs.writeFileSync(path.join(dir, 'be.env'), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]));
  fs.writeFileSync(path.join(dir, 'big.txt'), 'a line\n'.repeat(200_000)); fs.writeFileSync(path.join(dir, 'big.bin'), Buffer.alloc(1_500_000));
  git(dir, 'add', '.');
  const skipped = []; const found = scanStaged(dir, { onSkip: name => skipped.push(name) });
  assert.deepEqual(found.map(f => f.file).sort(), ['be.env', 'le.env']); assert.deepEqual(skipped, ['big.txt']);
  git(dir, 'rm', '-q', '--cached', 'le.env', 'be.env'); install(dir);
  const r = git(dir, 'commit', '-m', 'x');
  assert.equal(r.status, 0, r.stderr); assert.match(r.stderr, /not checked.*big\.txt/is); assert.doesNotMatch(r.stderr, /big\.bin/);
});

test('the Linux AppImage says why it cannot install the check, instead of one that stops working at the next start', { skip }, () => {
  const dir = repo('appimage');
  assert.throws(() => install(dir, { appImage: '/home/x/InfinityKeys.AppImage' }), /AppImage.*\.deb/);
  assert.ok(!fs.existsSync(path.join(dir, '.git', 'hooks', 'pre-commit')));
});
