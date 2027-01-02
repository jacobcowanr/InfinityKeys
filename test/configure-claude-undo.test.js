// Undoing `configure claude` takes out what InfinityKeys put in, puts back what was there, and doesn't claim more than it did.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const vault = new Vault().init();
let dir, file;
beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-undo-'))); file = path.join(dir, '.claude', 'settings.json'); fs.mkdirSync(path.dirname(file)); vault.updateSettings({ gatewayPort: 8790 }); });
const run = (...a) => { const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js'), 'configure', 'claude', ...a], { env: { ...process.env, HOME: dir, USERPROFILE: dir, CLAUDE_CONFIG_DIR: '' }, encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr }; };
const put = (v, f = file) => fs.writeFileSync(f, JSON.stringify(v)); const env = () => JSON.parse(fs.readFileSync(file, 'utf8')).env;

test('after a port change it is still undone', () => {
  put({ model: 'opus' }); assert.equal(run().status, 0); assert.match(env().ANTHROPIC_BASE_URL, /:8790\/anthropic$/);
  vault.updateSettings({ gatewayPort: 9123 });
  assert.match(run('--remove').out, /no longer goes through InfinityKeys/); assert.equal(env(), undefined);
});

test('the address and token that were there before come back, also after configuring twice', () => {
  const mine = { ANTHROPIC_BASE_URL: 'https://proxy.example', ANTHROPIC_AUTH_TOKEN: 'fake-my-own-token', FOO: '1' };
  put({ env: mine }); run(); run('--model', 'auto');
  const r = run('--remove'); assert.deepEqual(env(), mine); assert.match(r.out, /https:\/\/proxy\.example/); assert.ok(!r.out.includes('fake-my-own-token'));
});

test('with nothing of InfinityKeys in it, it says so and changes nothing', () => {
  for (const e of [{ ANTHROPIC_BASE_URL: 'https://proxy.example', ANTHROPIC_AUTH_TOKEN: 'fake' }, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:4000/anthropic', ANTHROPIC_AUTH_TOKEN: 'not-ours' }, { FOO: '1' }]) {
    put({ env: e }); const before = fs.readFileSync(file, 'utf8'); const r = run('--remove');
    assert.match(r.out, /Nothing to change/); assert.doesNotMatch(r.out, /no longer goes through/); assert.equal(fs.readFileSync(file, 'utf8'), before);
    if (e.ANTHROPIC_BASE_URL) assert.ok(r.out.includes(e.ANTHROPIC_BASE_URL), r.out);
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['settings.json'], 'and makes no backup');
});

test('a settings file that is a link stays one, but a key is not written into a repository through it', { skip: process.platform === 'win32' }, () => {
  const dots = path.join(dir, 'dotfiles'); fs.mkdirSync(dots); const real = path.join(dots, 'claude.json');
  put({ model: 'opus' }, real); fs.symlinkSync(real, file);
  run(); assert.ok(fs.lstatSync(file).isSymbolicLink()); assert.match(fs.readFileSync(real, 'utf8'), /\/anthropic/);
  fs.mkdirSync(path.join(dots, '.git'));
  const before = fs.readFileSync(real, 'utf8'); const r = run('--model', 'x'); assert.equal(r.status, 1); assert.match(r.out, /git work tree/); assert.equal(fs.readFileSync(real, 'utf8'), before);
  const removed = run('--remove'); assert.equal(removed.status, 1, 'taking the key out inside a repository is refused'); assert.match(removed.out, /git work tree/); assert.equal(fs.readFileSync(real, 'utf8'), before); assert.ok(fs.lstatSync(file).isSymbolicLink());
});
