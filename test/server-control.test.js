// Start, stop, snapshot and reconcile a linked Thunder server, against an in-memory account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, fakeThunder, ready, instance } from './server-fakes.js';
import { HostError } from '../src/core/hosts/request.js';

const withRunning = (snaps = [ready()]) => { const h = fakeThunder(); h.instances = [instance()]; h.snaps = snaps; return h; };
const stoppedHost = (snaps = [ready()]) => { const h = fakeThunder(); h.snaps = snaps; return h; };

test('stop refuses without a ready snapshot of the linked name', async () => {
  for (const snaps of [[], [ready('other')], [ready('qwen', { status: 'PENDING' })]]) {
    const r = await rig({ host: withRunning(snaps), linkPatch: { state: 'running' } });
    await assert.rejects(r.control.stop(r.k), /No ready snapshot named qwen, so the server was not deleted/);
    assert.deepEqual(r.host.removed, []);
    assert.equal(r.server().state, 'running');
  }
});

test('stop deletes the entry that matches the uuid, whatever its id is now', async () => {
  const host = withRunning();
  host.instances = [instance('someoneElse'), instance('abc123', { id: '1' })];
  const r = await rig({ host, linkPatch: { state: 'running' } });
  await r.control.stop(r.k);
  assert.deepEqual(host.removed, ['1']);
  assert.equal(r.server().state, 'stopped');
});

test('stopped is shown only once the list no longer has the server', async () => {
  const host = withRunning(); host.keepOnRemove = true;
  const r = await rig({ host, linkPatch: { state: 'running' } });
  await assert.rejects(r.control.stop(r.k), /not confirmed/);
  assert.equal(r.server().state, 'running');
  assert.match(r.server().message, /not confirmed/);
});

test('without a server ID, stop refuses rather than claim it is stopped', async () => {
  const r = await rig({ host: withRunning(), linkPatch: { uuid: null, state: 'failed' } });
  await assert.rejects(r.control.stop(r.k), /website/);
  assert.equal(r.server().state, 'failed');
});

test('two starts create one instance, restore the snapshot and save the new address', async () => {
  const r = await rig({ host: stoppedHost([ready('qwen', { minimumDiskSizeGb: 150 })]), linkPatch: { state: 'stopped' } });
  await Promise.all([r.control.start(r.k), r.control.start(r.k)]);
  assert.equal(r.host.created, 1);
  assert.deepEqual(r.host.createArgs[0], { snapshotName: 'qwen', gpuType: 'a6000', numGpus: 1, cpuCores: 6, diskGb: 150 });
  assert.deepEqual(r.host.ports, [['0', 8000]]);
  assert.equal(r.vault.getKey(r.k).baseUrl, 'https://new1-8000.thundercompute.net/v1');
  assert.equal(r.server().state, 'running');
  assert.equal(r.server().uuid, 'new1');
  assert.deepEqual(r.models.calls.at(-1), ['https://new1-8000.thundercompute.net/v1/models', 'Bearer fake-model-key-0000000000']);
});

test('start adopts an instance that is already there', async () => {
  const r = await rig({ host: withRunning(), linkPatch: { state: 'stopped' } });
  await r.control.start(r.k);
  assert.equal(r.host.created, 0);
  assert.equal(r.server().state, 'running');
});

test('start needs a ready snapshot', async () => {
  const r = await rig({ host: stoppedHost([]), linkPatch: { state: 'stopped' } });
  await assert.rejects(r.control.start(r.k), /No ready snapshot named qwen/);
  assert.equal(r.host.created, 0);
  assert.equal(r.server().state, 'stopped');
});

test('the new ID is saved before waiting, and a later failure says it may be billing', async () => {
  const host = stoppedHost();
  host.on.create = () => { host.fail.list = new HostError('Could not reach Thunder Compute (offline).'); };
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  host.fail = {};
  await assert.rejects(r.control.start(r.k), /offline/);
  assert.equal(r.server().uuid, 'new1');
  assert.equal(r.server().state, 'failed');
  assert.match(r.server().message, /may be billing/);
});

test('a refused create is just stopped; an unclear one says to check the website', async () => {
  const host = stoppedHost();
  host.fail.create = new HostError('Thunder Compute answered 400: no capacity', 400);
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  await assert.rejects(r.control.start(r.k), /no capacity/);
  assert.equal(r.server().state, 'stopped');
  host.fail.create = new HostError('Could not reach Thunder Compute (timeout).');
  await assert.rejects(r.control.start(r.k), /timeout/);
  assert.equal(r.server().state, 'failed');
  assert.match(r.server().message, /website/);
});

test('a server that never answers gives up after 20 minutes and says it may be billing', async () => {
  const r = await rig({ host: stoppedHost(), linkPatch: { state: 'stopped' } });
  r.models.status = 502;
  const t0 = r.clock.t;
  await assert.rejects(r.control.start(r.k), /not ready/);
  assert.ok(r.clock.t - t0 >= 20 * 60_000 && r.clock.t - t0 < 22 * 60_000);
  assert.equal(r.server().state, 'failed');
  assert.match(r.server().message, /may be billing/);
});

test('stop during a start cancels it and deletes the server', async () => {
  const host = stoppedHost();
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  r.models.status = 502;
  let stopping;
  host.on.addPort = () => { stopping = r.control.stop(r.k); };
  await r.control.start(r.k);
  await stopping;
  assert.equal(host.created, 1);
  assert.equal(host.instances.length, 0);
  assert.equal(r.server().state, 'stopped');
});

test('a crash during create never leads to a second create on its own', async () => {
  const r = await rig({ host: stoppedHost(), linkPatch: { state: 'starting', uuid: null } });
  await r.control.reconcile();
  assert.equal(r.host.created, 0);
  assert.equal(r.server().state, 'failed');
  assert.match(r.server().message, /website/);
});

test('reconcile shows what the website shows', async () => {
  const gone = await rig({ host: stoppedHost(), linkPatch: { state: 'running' } });
  await gone.control.reconcile();
  assert.equal(gone.server().state, 'stopped');

  const host = withRunning();
  const back = await rig({ host, linkPatch: { state: 'stopped' } });
  back.vault.updateKey(back.k, { baseUrl: 'https://old999-8000.thundercompute.net/v1' });
  await back.control.reconcile();
  assert.equal(back.server().state, 'running');
  assert.equal(back.vault.getKey(back.k).baseUrl, 'https://abc123-8000.thundercompute.net/v1');
  assert.equal(back.server().snapshotAt, 1);
});

test('a host error changes nothing on reconcile', async () => {
  const host = withRunning(); host.fail.list = new HostError('Could not reach Thunder Compute (offline).');
  const r = await rig({ host, linkPatch: { state: 'running' } });
  await r.control.reconcile();
  assert.equal(r.server().state, 'running');
});

test('save snapshot keeps the old name until the new one is ready', async () => {
  const host = withRunning([ready('qwen-202501010000')]);
  const r = await rig({ host, linkPatch: { state: 'running', snapshotName: 'qwen-202501010000' } });
  let polls = 0;
  host.on.snapshots = () => {
    if (!host.saved.length) return;
    assert.equal(r.server().snapshotName, 'qwen-202501010000');
    if (++polls === 3) host.snaps.at(-1).status = 'READY';
  };
  await r.control.saveSnapshot(r.k);
  assert.deepEqual(host.saved, [['0', 'qwen-202601020304']]);
  assert.equal(r.server().snapshotName, 'qwen-202601020304');
  assert.equal(r.server().snapshotAt, 2);
});

test('stop waits for a snapshot that is still being saved', async () => {
  const host = withRunning([ready(), ready('qwen-202601020304', { status: 'PENDING' })]);
  const r = await rig({ host, linkPatch: { state: 'running', savingSnapshot: { name: 'qwen-202601020304', at: Date.parse('2026-01-02T03:04:00Z') } } });
  await assert.rejects(r.control.stop(r.k), /still being saved/);
  assert.deepEqual(host.removed, []);
});
