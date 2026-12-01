// A closed stdout (EPIPE) must never crash the main process; screenshot mode only runs behind an env flag.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { installPipeGuards, log, isPipeError } from '../src/main/safe-log.js';

const epipe = () => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });

test('EPIPE on stdout/stderr is swallowed, other errors go to the handler', () => {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter(); proc.stderr = new EventEmitter();
  const others = [];
  installPipeGuards(proc, (e) => others.push(e.message));
  assert.doesNotThrow(() => proc.stdout.emit('error', epipe()));
  assert.doesNotThrow(() => proc.stderr.emit('error', epipe()));
  proc.emit('uncaughtException', epipe());
  assert.deepEqual(others, []);
  proc.emit('uncaughtException', new Error('real bug'));
  assert.deepEqual(others, ['real bug']);
  installPipeGuards(proc, () => {});                     // idempotent
  assert.equal(proc.listenerCount('uncaughtException'), 1);
  assert.equal(proc.stdout.listenerCount('error'), 1);
});

test('log() never throws, even when stdout is closed or write throws', () => {
  const real = process.stdout.write;
  try {
    process.stdout.write = () => { throw epipe(); };
    assert.doesNotThrow(() => log('[smoke] dark-vault'));
  } finally { process.stdout.write = real; }
  assert.ok(isPipeError(epipe()) && !isPipeError(new Error('x')));
});

test('main uses the safe logger and keeps screenshot mode behind INFINITYKEYS_SMOKE_DIR', () => {
  const src = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  assert.ok(!/console\.log\(/.test(src), 'no raw console.log in the main process');
  assert.match(src, /installPipeGuards\(/);
  assert.match(src, /const SMOKE_DIR = process\.env\.INFINITYKEYS_SMOKE_DIR;/);
  assert.match(src, /if \(SMOKE_DIR\) \{ smokeShots\(\)/);
  assert.match(src, /if \(process\.env\.INFINITYKEYS_SMOKE_THEMES\)/);
});
