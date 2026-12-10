// Auto-stop after idle minutes: only when nothing is running, and never at the cost of the snapshot rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rig, fakeThunder, ready, instance } from './server-fakes.js';
import { HostError } from '../src/core/hosts/request.js';

const MIN = 60_000;
async function running({ snaps = [ready()], linkPatch = {} } = {}) {
  const host = fakeThunder(); host.instances = [instance()]; host.snaps = snaps;
  return rig({ host, linkPatch: { state: 'running', ...linkPatch } });
}

test('stops at 20 idle minutes, not before, and says so', async () => {
  const r = await running();
  r.clock.t += 19 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
  r.clock.t += MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, ['0']);
  assert.equal(r.server().state, 'stopped');
  assert.deepEqual(r.notes, ['InfinityKeys: server stopped: Stopped my server after 20 idle minutes.']);
});

test('a request in progress keeps the server up, and the clock restarts when it ends', async () => {
  const r = await running();
  const done = r.use.begin(r.k);
  r.clock.t += 60 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
  done();
  r.clock.t += 19 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
  r.clock.t += MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, ['0']);
});

test('idle minutes 0 turns auto-stop off', async () => {
  const r = await running({ linkPatch: { idleMinutes: 0 } });
  r.clock.t += 600 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
});

test('a request that arrives as the stop begins is not cut off', async () => {
  const r = await running();
  r.host.on.snapshots = () => { r.use.begin(r.k); };
  r.clock.t += 20 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
  assert.equal(r.server().state, 'running');
});

test('offline: nothing changes, nothing is deleted, and the next minute tries again', async () => {
  const r = await running();
  r.host.fail.list = new HostError('Could not reach Thunder Compute (offline).');
  r.clock.t += 20 * MIN;
  await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
  assert.equal(r.server().state, 'running');
  delete r.host.fail.list;
  r.clock.t += MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, ['0']);
});

test('no ready snapshot: it stays up and warns once, not every minute', async () => {
  const r = await running({ snaps: [] });
  r.clock.t += 20 * MIN; await r.control.idleTick();
  r.clock.t += MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, []);
  assert.deepEqual(r.notes, ['InfinityKeys: server still billing: my server is idle but has no ready snapshot, so it is still running and billing.']);
});

test('time asleep counts: an idle server stops on the first check after waking', async () => {
  const r = await running();
  r.clock.t += 180 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, ['0']);
});

test('a server whose start failed is still stopped when idle', async () => {
  const r = await running({ linkPatch: { state: 'failed' } });
  r.clock.t += 20 * MIN; await r.control.idleTick();
  assert.deepEqual(r.host.removed, ['0']);
});
