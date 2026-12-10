import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome } from './helpers.js';
import { createGateway, readGatewayLog } from '../src/core/gateway.js';
import { Vault } from '../src/core/vault.js';
import { healthReport } from '../src/core/health.js';

test('log tail returns the newest valid entries, preserving Unicode and route sanitization', t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const log = path.join(home, 'gateway-log.jsonl');
  const event = (n, data = '') => JSON.stringify({ type: 'served', n, data, path: '/v1/chat?private=masked' });
  fs.writeFileSync(log, event(0, 'a'.repeat(2 * 1024 * 1024)) + '\n' + event(1, '藤'.repeat(16000)) + '\n' +
    event(2, 'é🐈') + '\r\n{partial\n' + event(3, '猫'));
  assert.deepEqual(readGatewayLog(3).map(e => e.n), [3, 2, 1]);
  assert.equal(readGatewayLog(3)[2].data, '藤'.repeat(16000));
  assert.equal(readGatewayLog(1)[0].data, '猫');
  assert.equal(readGatewayLog(1)[0].path, '/v1/chat');
  assert.deepEqual(readGatewayLog(0), []);
  fs.unlinkSync(log);
  assert.deepEqual(readGatewayLog(), []);
});

test('model list opens the vault once and public health does not decrypt it', async t => {
  const home = tempHome();
  const vault = new Vault().init(), key = vault.getSettings().universalKey;
  const gateway = createGateway({ vault });
  await gateway.start(0);
  t.after(async () => { await gateway.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${gateway.port}`;
  const read = vault.read.bind(vault); let reads = 0;
  vault.read = () => { reads++; return read(); };
  const health = await (await fetch(url + '/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.profile, undefined);
  assert.equal(reads, 0);
  const headers = { Authorization: 'Bearer ' + key };
  const full = await (await fetch(url + '/health', { headers })).json();
  assert.equal(typeof full.profile, 'string');
  assert.equal(reads, 1);
  reads = 0;
  const models = await (await fetch(url + '/v1/models', { headers })).json();
  assert.ok(models.data.some(m => m.id === 'auto'));
  assert.equal(reads, 1);
});

test('renderer projections share one snapshot without exposing the stored secret', t => {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const v = new Vault().init();
  const secret = 'synthetic-fixture-key-01234567890';
  const k = v.addKey({ name: 'Fixture', provider: 'groq', secret });
  v.setChain([{ keyId: k.id, model: 'fixture-model' }]);
  const data = v.read();
  v.read = () => assert.fail('no rereads when using a snapshot');
  assert.equal(v.listKeys(data)[0].name, 'Fixture');
  assert.equal(v.getChain(data)[0].model, 'fixture-model');
  assert.equal(healthReport(v, data).counts.total, 1);
  assert.doesNotMatch(JSON.stringify(v.listKeys(data)), new RegExp(secret));
});
