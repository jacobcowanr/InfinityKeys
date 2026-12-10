// Cases from the branch review: each one could lose a reply, a disk or money.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, fakeThunder, ready, instance } from './server-fakes.js';
import { linkFor } from '../src/core/server-link.js';

const MIN = 60_000;
const withHost = (instances, snaps = [ready()]) => { const h = fakeThunder(); h.instances = instances; h.snaps = snaps; return h; };
const addLinked = (r, name, patch) => {
  const k = r.vault.addKey({ name, provider: 'custom', secret: `fake-${name}-0000000000`, baseUrl: 'https://x.example/v1' }).id;
  r.vault.setServer(k, { ...r.server(), ...patch });
  return k;
};

test('a server started on the website is not doubled without asking', async () => {
  const r = await rig({ host: withHost([instance('web999')]), linkPatch: { state: 'stopped' } });
  await assert.rejects(r.control.start(r.k), /web999.*website/s);
  assert.equal(r.host.created, 0);
  assert.equal(r.server().state, 'stopped');
  assert.match(r.server().message, /website/);
  await r.control.start(r.k, { anyway: true });
  assert.equal(r.host.created, 1);
});

test('another linked key\'s server is not mistaken for a stray one', async () => {
  const r = await rig({ host: withHost([instance('web999')]), linkPatch: { state: 'stopped' } });
  addLinked(r, 'second', { uuid: 'web999', state: 'running' });
  await r.control.start(r.k);
  assert.equal(r.host.created, 1);
});

test('the row warns about a stray server, and the warning goes when it does', async () => {
  const r = await rig({ host: withHost([instance('web999')]), linkPatch: { state: 'running' } });
  await r.control.reconcile();
  assert.equal(r.server().state, 'stopped');
  assert.match(r.server().message, /web999.*billing/s);
  r.host.instances = [];
  await r.control.reconcile();
  assert.equal(r.server().message, '');
});

test('a server stuck short of running says it may be billing and is stopped when idle', async () => {
  const r = await rig({ host: withHost([instance('abc123', { status: 'STARTING' })]), linkPatch: { state: 'running' } });
  await r.control.reconcile();
  assert.equal(r.server().state, 'starting');
  assert.match(r.server().message, /billing/);
  r.clock.t += 20 * MIN;
  await r.control.idleTick();
  assert.deepEqual(r.host.removed, ['0']);
});

test('a cancelled start that cannot be stopped does not sit at Starting', async () => {
  const host = withHost([]);
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  r.models.status = 502;
  let stopping;
  host.on.addPort = () => { host.snaps = []; stopping = r.control.stop(r.k); stopping.catch(() => {}); };
  await r.control.start(r.k);
  await assert.rejects(stopping, /No ready snapshot/);
  assert.equal(r.server().state, 'failed');
  assert.match(r.server().message, /billing/);
});

test('a linked key and its account key cannot be deleted out from under a server', async () => {
  const r = await rig({ host: withHost([]) });
  assert.throws(() => r.vault.removeKey(r.k), /Unlink it first/);
  assert.throws(() => r.vault.removeKey(r.server().accountKeyId), /account key for my server/);
  r.vault.setServer(r.k, null);
  assert.equal(r.vault.removeKey(r.k), true);
});

test('a key that is no longer a Thunder account key is not sent to Thunder', async () => {
  const r = await rig({ host: withHost([instance()]), linkPatch: { state: 'running' } });
  r.vault.updateKey(r.server().accountKeyId, { provider: 'openai' });
  let asked = 0;
  r.host.on.list = () => { asked++; };
  await assert.rejects(r.control.stop(r.k), /Thunder Compute account key/);
  await r.control.reconcile();
  assert.equal(asked, 0);
});

test('two keys cannot be linked to one server', async () => {
  const r = await rig({ host: withHost([]) });
  const other = { id: 'k2', provider: 'custom', baseUrl: 'https://abc123-8000.thundercompute.net/v1' };
  const input = { host: 'thunder', accountKeyId: r.server().accountKeyId, snapshotName: 'qwen', gpuType: 'a6000', numGpus: 1, cpuCores: 6, diskGb: 100 };
  assert.throws(() => linkFor(other, input, r.vault.read().keys), /my server is already linked to this server/);
});
