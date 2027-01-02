// The lock file beside the vault: a crash must not leave the vault read-only, and two processes must never both hold it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync } from 'node:fs';
import os from 'node:os';
import { syncBuiltinESMExports } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { tempHome } from './helpers.js';

tempHome();
const { Vault, lockIsStale } = await import('../src/core/vault.js');
const { lockFile } = await import('../src/core/paths.js');
const vault = new Vault().init();
const lock = (pid, at = Date.now()) => { fs.writeFileSync(lockFile(), String(pid)); fs.utimesSync(lockFile(), at / 1000, at / 1000); };
const HOUR = 3_600_000;
const bootedAt = () => Date.now() - os.uptime() * 1000;
async function other(t) {   // an unrelated program
  const p = spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => p.kill()); await once(p.stdout, 'data'); return p;
}

test('a lock from before the last restart is taken over, whatever program has its number now', async t => {
  const p = await other(t); lock(p.pid, bootedAt() - HOUR);
  const started = Date.now();
  vault.updateSettings({ reminderLeadDays: 9 });
  assert.equal(vault.getSettings().reminderLeadDays, 9);
  assert.ok(Date.now() - started < 3000);
  assert.ok(!existsSync(lockFile()));
});

test('so is a lock whose number went to a program that started later', { skip: process.platform === 'win32' ? 'Windows has no quick way to ask when a program started' : false }, async t => {
  const p = await other(t);
  lock(p.pid, Math.max(Date.now() - HOUR, bootedAt() + 1000));   // after the restart, before that program
  vault.updateSettings({ reminderLeadDays: 10 });
  assert.equal(vault.getSettings().reminderLeadDays, 10);
});

test('a lock of a program that is still at work is kept', async t => {
  const p = await other(t);
  lock(p.pid);
  assert.equal(lockIsStale(lockFile()), false);
  assert.throws(() => vault.updateSettings({ reminderLeadDays: 11 }), /Timed out waiting for vault lock/);
  assert.equal(fs.readFileSync(lockFile(), 'utf8'), String(p.pid), 'and is still there');
  fs.rmSync(lockFile());
});

test('when two processes find the same dead lock, the second does not remove the lock the first one just took', async t => {
  const p = await other(t);
  lock(99999999);   // no such program
  const real = { read: fs.readFileSync, rm: fs.rmSync, rename: fs.renameSync };
  t.after(() => { Object.assign(fs, { readFileSync: real.read, rmSync: real.rm, renameSync: real.rename }); syncBuiltinESMExports(); });
  let swapped = false; const removed = [];
  fs.readFileSync = (f, ...a) => {
    const text = real.read(f, ...a);
    // Right after this process has read the dead number, the other process takes the lock.
    if (f === lockFile() && !swapped) { swapped = true; lock(p.pid); setTimeout(() => {}, 0); }
    return text;
  };
  const watch = (f) => { if (f === lockFile() && existsSync(f) && real.read(f, 'utf8') === String(p.pid)) removed.push(f); };
  fs.rmSync = (f, ...a) => { watch(f); return real.rm(f, ...a); };
  fs.renameSync = (f, ...a) => { watch(f); return real.rename(f, ...a); };
  syncBuiltinESMExports();
  assert.throws(() => vault.updateSettings({ reminderLeadDays: 12 }), /Timed out waiting for vault lock/);
  assert.deepEqual(removed, []);
  real.rm(lockFile(), { force: true });
});

test('a takeover that was cut short does not block the next one', () => {
  lock(99999999);
  fs.writeFileSync(`${lockFile()}.takeover`, '');
  const old = Date.now() / 1000 - 60; fs.utimesSync(`${lockFile()}.takeover`, old, old);
  vault.updateSettings({ reminderLeadDays: 13 });
  assert.equal(vault.getSettings().reminderLeadDays, 13);
  assert.ok(!existsSync(`${lockFile()}.takeover`));
});
