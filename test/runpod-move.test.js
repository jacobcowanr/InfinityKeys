// RunPod Start when the pod's own machine has no free GPU: the same pod is made on another machine. Made-up IDs and fake keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunpod } from '../src/core/hosts/runpod.js';
import { HostError } from '../src/core/hosts/request.js';
import { cleanServerLink } from '../src/core/server-link.js';
import { rig } from './server-fakes.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const FULL = 'RunPod answered 400: There are not enough free GPUs on the host machine to start this pod.';

/** A pod the way RunPod's API describes it. */
const record = (extra = {}) => ({
  id: 'pod1', name: 'my model', status: 'EXITED', actions: ['start', 'terminate'], image: 'ghcr.io/example/server:cuda', args: '', cmd: [], entrypoint: [],
  disk: 40, mounts: {}, ports: ['8000/http'], env: { MODEL_URL: 'https://example.com/m.gguf', API_KEY: 'fake-pod-key' }, registry: null,
  gpu: { id: 'NVIDIA RTX A5000', count: 1, vcpuCount: 9, memory: 50 }, cloud: 'SECURE', dataCenterId: 'EU-RO-1', cudaVersion: '12.8', template: null,
  cost: 0.27, locked: false, runtime: null, globalNetworking: { enabled: false }, ...extra });

// ---- the API calls ---------------------------------------------------------
const apiFor = (answer) => {
  const calls = [];
  const api = createRunpod({ token: 'fake-runpod-account-000', fetchImpl: async (url, init) => { calls.push([init.method, url, init.body && JSON.parse(init.body)]); return answer(url, init); } });
  return { api, calls };
};

test('a pod is copied with its own settings and nothing about the machine it was on', async () => {
  const { api, calls } = apiFor((url, init) => init.method === 'POST' ? json(record({ id: 'pod2', status: 'PROVISIONING' }), 201) : json(record()));
  const { body, cost } = await api.copyOf('pod1');
  assert.equal(cost, 0.27);
  assert.deepEqual(body, { name: 'my model', image: 'ghcr.io/example/server:cuda', disk: 40, ports: ['8000/http'],
    env: { MODEL_URL: 'https://example.com/m.gguf', API_KEY: 'fake-pod-key' }, gpu: { id: 'NVIDIA RTX A5000', count: 1 }, cloud: 'SECURE' });
  assert.deepEqual(await api.create(body), { id: 'pod2', cost: 0.27 });
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [['GET', 'https://api.runpod.io/v2/pods/pod1'], ['POST', 'https://api.runpod.io/v2/pods']]);
  assert.deepEqual(calls[1][2], body);
});

test('a start command and a private-image login are copied too', async () => {
  const { api } = apiFor(() => json(record({ args: '--model x', cmd: ['--model', 'x'], registry: 'reg1' })));
  const { body } = await api.copyOf('pod1');
  assert.equal(body.args, '--model x');
  assert.equal(body.registry, 'reg1');
  assert.equal('cmd' in body, false);
});

test('a pod that cannot be copied safely is refused with the reason', async () => {
  for (const [extra, why] of [
    [{ mounts: { persistent: { size: 20, path: '/workspace' } } }, /storage/],
    [{ mounts: { network: [{ volumeId: 'v', path: '/data' }] } }, /storage/],
    [{ mounts: { global: [{ volumeId: 'v' }] } }, /storage/],
    [{ gpu: undefined }, /GPU/],
    [{ cluster: { id: 'c' } }, /cluster/],
    [{ image: '' }, /unexpected answer/],
    [{ gpu: { count: 1 } }, /unexpected answer/],
    [{ cost: undefined }, /unexpected answer/],
    [{ mounts: undefined }, /unexpected answer/]
  ]) await assert.rejects(apiFor(() => json(record(extra))).api.copyOf('pod1'), why, JSON.stringify(extra));
});

test('an empty storage list is not storage', async () => {
  const { api } = apiFor(() => json(record({ mounts: { network: [], global: [] } })));
  assert.equal((await api.copyOf('pod1')).body.name, 'my model');
});

test('a create answer without an ID is an error, and every page of pods is read', async () => {
  await assert.rejects(apiFor(() => json({})).api.create({}), /did not return/);
  const { api } = apiFor((url) => url.includes('cursor=next%2F1') ? json({ pods: [{ id: 'b', name: 'B', status: 'EXITED', env: { X: 'y' } }] })
    : json({ pods: [{ id: 'a', name: 'A', status: 'RUNNING' }], pagination: { nextCursor: 'next/1' } }));
  assert.deepEqual(await api.list(), [{ id: 'a', name: 'A', status: 'RUNNING' }, { id: 'b', name: 'B', status: 'EXITED' }]);
  await assert.rejects(apiFor(() => json({})).api.list(), /unexpected answer/);
});

// ---- Start through the controller -------------------------------------------
/** A RunPod account. pod1's machine is full unless `full` is false. */
function fleet({ full = true, cost = 0.27, copyFails = null, createFails = null, others = [] } = {}) {
  const host = { pods: new Map([['pod1', { id: 'pod1', name: 'my model', status: 'EXITED' }], ...others.map(p => [p.id, p])]), actions: [], created: [], onCreate: null, stopFails: null,
    async get(id) { const p = host.pods.get(id); if (!p) throw new HostError('RunPod answered 404', 404); return { status: p.status }; },
    async list() { return [...host.pods.values()].map(p => ({ ...p })); },
    async copyOf() { if (copyFails) throw copyFails; return { body: { name: 'my model' }, cost: 0.27 }; },
    async create(body) {
      host.created.push(body); await host.onCreate?.();
      if (createFails) throw createFails;
      host.pods.set('pod2', { id: 'pod2', name: body.name, status: 'RUNNING' });
      return { id: 'pod2', cost };
    },
    async action(id, action) {
      host.actions.push(`${action} ${id}`);
      if (action === 'start' && full && id === 'pod1') throw new HostError(FULL, 400);
      if (action === 'stop' && host.stopFails) throw host.stopFails;
      host.pods.get(id).status = action === 'start' ? 'RUNNING' : 'EXITED';
    } };
  return host;
}

async function moveRig(host, { baseUrl = 'https://pod1-8000.proxy.runpod.net/v1', notes = '' } = {}) {
  const r = await rig({ host });
  const account = r.vault.addKey({ name: 'runpod account', provider: 'runpod', secret: 'fake-runpod-account-0000000000' });
  r.vault.updateKey(r.k, { baseUrl, notes });
  r.vault.setServer(r.k, { ...cleanServerLink({ host: 'runpod', accountKeyId: account.id, podId: 'pod1' }, { key: r.vault.getKey(r.k), keys: r.vault.read().keys }), state: 'stopped' });
  return { ...r, key: () => r.vault.getKey(r.k) };
}

test('when the machine is full, the same pod is made elsewhere and the key follows it', async () => {
  const host = fleet();
  const r = await moveRig(host, { notes: 'RunPod pod pod1 (A5000). Vision.' });
  await r.control.start(r.k);
  assert.equal(host.created.length, 1);
  assert.equal(r.server().podId, 'pod2');
  assert.equal(r.server().state, 'running');
  assert.equal(r.key().baseUrl, 'https://pod2-8000.proxy.runpod.net/v1');
  assert.equal(r.key().notes, 'RunPod pod pod2 (A5000). Vision.');
  assert.equal(r.models.calls.at(-1)[0], 'https://pod2-8000.proxy.runpod.net/v1/models');
  assert.equal(host.pods.get('pod1').status, 'EXITED', 'the old pod is kept, stopped');
  assert.deepEqual(host.actions, ['start pod1']);
  assert.match(r.server().message, /pod1/);
  assert.doesNotMatch(r.server().message, /website/i, 'no "start another server?" warning on the next Start');
});

test('a machine with a free GPU is used as before', async () => {
  const host = fleet({ full: false });
  const r = await moveRig(host);
  await r.control.start(r.k);
  assert.equal(host.created.length, 0);
  assert.equal(r.server().podId, 'pod1');
});

test('any other refusal never makes a new pod', async () => {
  const host = fleet();
  host.action = async () => { throw new HostError('RunPod answered 402: Insufficient balance', 402); };
  const r = await moveRig(host);
  await assert.rejects(r.control.start(r.k), /balance/);
  assert.equal(host.created.length, 0);
  assert.equal(r.server().state, 'stopped');
});

test('a pod that must not be copied stays stopped and says why', async () => {
  const host = fleet({ copyFails: new Error('This pod has saved storage, so it was not moved.') });
  const r = await moveRig(host);
  await assert.rejects(r.control.start(r.k), /saved storage/);
  assert.equal(host.created.length, 0);
  assert.equal(r.server().state, 'stopped');
  assert.match(r.server().message, /free GPU.*saved storage/);
});

test('a key whose address is not this pod\'s is not moved', async () => {
  const host = fleet();
  const r = await moveRig(host, { baseUrl: 'https://models.example.com/v1' });
  await assert.rejects(r.control.start(r.k), /address/);
  assert.equal(host.created.length, 0);
  assert.equal(r.server().state, 'stopped');
});

test('an untracked pod of the same name that is already up blocks a second one', async () => {
  for (const status of ['RUNNING', 'PROVISIONING', 'STARTING']) {
    const host = fleet({ others: [{ id: 'podX', name: 'my model', status }] });
    const r = await moveRig(host);
    await assert.rejects(r.control.start(r.k), /podX/);
    assert.equal(host.created.length, 0, status);
    assert.equal(r.server().state, 'stopped');
    assert.match(r.server().message, /website/, 'Start then asks first');
    await r.control.start(r.k, { anyway: true });
    assert.equal(host.created.length, 1);
  }
});

test('a stopped pod of the same name, or a running one with another name, blocks nothing', async () => {
  const host = fleet({ others: [{ id: 'podX', name: 'my model', status: 'EXITED' }, { id: 'podY', name: 'other', status: 'RUNNING' }] });
  const r = await moveRig(host);
  await r.control.start(r.k);
  assert.equal(r.server().podId, 'pod2');
});

test('when RunPod has no GPU anywhere, the pod stays stopped with both reasons', async () => {
  const host = fleet({ createFails: new HostError('RunPod answered 400: no instances available', 400) });
  const r = await moveRig(host);
  await assert.rejects(r.control.start(r.k), /no instances available/);
  assert.equal(r.server().state, 'stopped');
  assert.equal(r.server().podId, 'pod1');
  assert.match(r.server().message, /no instances available/);
  assert.equal(r.key().baseUrl, 'https://pod1-8000.proxy.runpod.net/v1');
});

test('a create RunPod never answered is reported as possibly billing, and the warning outlives the next status check', async () => {
  const host = fleet({ createFails: new HostError('Could not reach RunPod (timeout).') });
  const r = await moveRig(host);
  await assert.rejects(r.control.start(r.k), /timeout/);
  assert.match(r.server().message, /Check the RunPod website/);
  await r.control.reconcile();
  assert.equal(r.server().state, 'stopped');
  assert.match(r.server().message, /Check the RunPod website/);
});

test('a new pod that costs more is stopped at once, and the next Start uses it', async () => {
  const host = fleet({ cost: 0.35 });
  const r = await moveRig(host);
  await assert.rejects(r.control.start(r.k), /\$0\.35/);
  assert.deepEqual(host.actions, ['start pod1', 'stop pod2']);
  assert.equal(r.server().state, 'stopped');
  assert.equal(r.server().podId, 'pod2');
  assert.match(r.server().message, /\$0\.35.*\$0\.27/);
  await r.control.reconcile();
  assert.match(r.server().message, /\$0\.35/, 'the price stays on screen');
  await r.control.start(r.k);
  assert.equal(host.created.length, 1);
  assert.equal(r.server().state, 'running');
});

test('a dearer pod that will not stop is reported as billing', async () => {
  const host = fleet({ cost: 0.35 });
  host.stopFails = new HostError('Could not reach RunPod (timeout).');
  const r = await moveRig(host);
  await assert.rejects(r.control.start(r.k));
  assert.equal(r.server().state, 'failed');
  assert.match(r.server().message, /may be billing/);
});

test('Stop pressed while the new pod is being made stops that pod, not the old one', async () => {
  const host = fleet();
  const r = await moveRig(host);
  let stopping;
  host.onCreate = () => { stopping = r.control.stop(r.k); };
  await r.control.start(r.k);
  await stopping;
  assert.equal(host.pods.get('pod2').status, 'EXITED');
  assert.equal(r.server().state, 'stopped');
  assert.equal(r.server().podId, 'pod2');
});
