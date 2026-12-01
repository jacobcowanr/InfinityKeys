import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempHome } from './helpers.js';

let classifyFailure, Vault;
const home = tempHome();
before(async () => {
  ({ classifyFailure } = await import('../src/core/gateway.js'));
  ({ Vault } = await import('../src/core/vault.js'));
});

test('5xx and network-style failures are server / provider_down', () => {
  assert.equal(classifyFailure(503, 'oops'), 'server');
  assert.equal(classifyFailure(500), 'server');
  const v = new Vault().init();
  const k = v.addKey({ name: 'down', provider: 'groq', secret: 'gsk_fakedown00000000000000000000' });
  v.setStatus(k.id, { state: 'provider_down', httpStatus: 503, message: 'Provider error 503' });
  assert.equal(v.listKeys()[0].status.state, 'provider_down');
  v.removeKey(k.id);
});

test('CLI list/export never print secrets; env writes a 600 file', () => {
  const v = new Vault().init();
  const secret = 'gsk_fakecli000000000000000000000';
  v.addKey({ name: 'cli key', provider: 'groq', secret, notes: 'n8n' });
  const cli = path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js');
  const env = { ...process.env, HOME: home, INFINITYKEYS_KEYSTORE: 'file' };
  const listed = spawnSync(process.execPath, [cli, 'list'], { encoding: 'utf8', env });
  assert.equal(listed.status, 0);
  assert.ok(!listed.stdout.includes(secret));
  assert.match(listed.stdout, /cli key/);
  const exp = path.join(home, 'out.json');
  const exported = spawnSync(process.execPath, [cli, 'export', exp], { encoding: 'utf8', env });
  assert.equal(exported.status, 0);
  const json = fs.readFileSync(exp, 'utf8');
  assert.ok(!json.includes(secret));
  const dotenv = path.join(home, '.env.ik');
  const wrote = spawnSync(process.execPath, [cli, 'env', dotenv], { encoding: 'utf8', env });
  assert.equal(wrote.status, 0);
  assert.ok(!wrote.stdout.includes(secret), 'env command must not print values');
  assert.equal(fs.statSync(dotenv).mode & 0o777, 0o600);
  assert.ok(fs.readFileSync(dotenv, 'utf8').includes(secret));
});
