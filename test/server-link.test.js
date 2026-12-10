// A server link on a key: its shape, the Thunder address format, and what a restored backup may do with it.
// Fake keys and made-up IDs only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let Vault, backup, link;
let vault, custom, thunderAccount, runpodAccount, ctx;
const KDF = { N: 2 ** 10, r: 8, p: 1 };
const PASS = 'a long test passphrase';

const thunderInput = () => ({ host: 'thunder', accountKeyId: thunderAccount.id, snapshotName: 'qwen', gpuType: 'A6000', numGpus: 1, cpuCores: 6, diskGb: 100 });
const runpodInput = () => ({ host: 'runpod', accountKeyId: runpodAccount.id, podId: 'pod123abc' });

before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  backup = await import('../src/core/backup.js');
  link = await import('../src/core/server-link.js');
  vault = new Vault().init();
  custom = vault.addKey({ name: 'my server', provider: 'custom', secret: 'fake-model-key-0000000000', baseUrl: 'https://abc123-8000.thundercompute.net/v1' });
  thunderAccount = vault.addKey({ name: 'thunder account', provider: 'thundercompute', secret: 'fake-thunder-account-0000000000' });
  runpodAccount = vault.addKey({ name: 'runpod account', provider: 'runpod', secret: 'fake-runpod-account-0000000000' });
  ctx = { key: vault.getKey(custom.id), keys: vault.read().keys };
});

test('the Thunder address is built from the instance uuid and read back from it', () => {
  assert.equal(link.thunderAddress('abc123', 8000), 'https://abc123-8000.thundercompute.net/v1');
  assert.deepEqual(link.uuidFromAddress('https://abc123-8000.thundercompute.net/v1'), { uuid: 'abc123', port: 8000 });
  assert.equal(link.uuidFromAddress('https://abc123-8000.thundercompute.net.evil.example/v1'), null);
  assert.equal(link.uuidFromAddress('http://abc123-8000.thundercompute.net/v1'), null);
  assert.equal(link.uuidFromAddress('not a url'), null);
});

test('a new link auto-stops after 20 idle minutes on port 8000', () => {
  const l = link.cleanServerLink(thunderInput(), ctx);
  assert.equal(l.idleMinutes, 20);
  assert.equal(l.port, 8000);
  assert.equal(l.state, 'unknown');
  assert.equal(link.cleanServerLink({ ...thunderInput(), idleMinutes: 0 }, ctx).idleMinutes, 0);
});

test('a link is refused when it could reach the wrong account or the wrong path', () => {
  assert.throws(() => link.cleanServerLink({ ...thunderInput(), accountKeyId: runpodAccount.id }, ctx), /Thunder Compute/);
  assert.throws(() => link.cleanServerLink({ ...runpodInput(), podId: '../pods' }, ctx), /pod ID/i);
  assert.throws(() => link.cleanServerLink({ ...thunderInput(), snapshotName: '' }, ctx), /snapshot name/i);
  assert.throws(() => link.cleanServerLink({ ...thunderInput(), host: 'elsewhere' }, ctx), /Thunder Compute or RunPod/);
  assert.throws(() => link.cleanServerLink(thunderInput(), { key: vault.getKey(thunderAccount.id), keys: ctx.keys }), /Custom or RunPod/);
  const rp = vault.getKey(runpodAccount.id);
  assert.throws(() => link.cleanServerLink(runpodInput(), { key: rp, keys: ctx.keys }), /own account key/);
});

test('only setServer writes a link, never a general key edit', () => {
  vault.updateKey(custom.id, { server: { host: 'thunder' } });
  assert.equal(vault.getKey(custom.id).server, undefined);
  vault.setServer(custom.id, link.cleanServerLink(thunderInput(), ctx));
  assert.equal(vault.getKey(custom.id).server.snapshotName, 'qwen');
  vault.patchServer(custom.id, { state: 'running' });
  assert.equal(vault.getKey(custom.id).server.state, 'running');
  assert.equal(vault.getKey(custom.id).server.snapshotName, 'qwen');
  vault.setServer(custom.id, null);
  assert.equal(vault.getKey(custom.id).server, undefined);
  assert.equal(vault.patchServer(custom.id, { state: 'running' }), false);   // unlinked mid-operation: nothing comes back
});

test('a restored backup never auto-stops a server another computer may be using', () => {
  vault.setServer(custom.id, { ...link.cleanServerLink(thunderInput(), ctx), state: 'running' });
  const data = vault.read();
  for (const mode of ['merge', 'replace', 'recover']) {
    tempHome();
    const other = new Vault().init();
    backup.restoreBackup(other, backup.encryptBackup(data, PASS, { kdf: KDF }), PASS, { mode });
    const k = other.read().keys.find(x => x.id === custom.id);
    assert.equal(k.server.idleMinutes, 0, mode);
    assert.equal(k.server.state, 'unknown', mode);
    assert.equal(k.server.snapshotName, 'qwen', mode);
  }
});
