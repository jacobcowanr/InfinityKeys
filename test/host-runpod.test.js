// RunPod pods: the two API calls, and start / stop / idle stop / reconcile through the controller.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunpod } from '../src/core/hosts/runpod.js';
import { HostError } from '../src/core/hosts/request.js';
import { cleanServerLink } from '../src/core/server-link.js';
import { rig } from './server-fakes.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('asks RunPod for one pod and sends start or stop, nothing else', async () => {
  const calls = [];
  const api = createRunpod({ token: 'fake-runpod-account-000', fetchImpl: async (url, init) => { calls.push([init.method, url, init.body, init.headers.Authorization, init.redirect]); return json({ id: 'pod1', status: 'EXITED' }); } });
  assert.deepEqual(await api.get('pod1'), { status: 'EXITED' });
  await api.action('pod1', 'start');
  assert.deepEqual(calls, [
    ['GET', 'https://api.runpod.io/v2/pods/pod1', undefined, 'Bearer fake-runpod-account-000', 'error'],
    ['POST', 'https://api.runpod.io/v2/pods/pod1/action', '{"action":"start"}', 'Bearer fake-runpod-account-000', 'error']
  ]);
});

test('never repeats the account key, and does not accept an answer without a status', async () => {
  const echo = createRunpod({ token: 'fake-runpod-account-000', fetchImpl: async () => json({ error: 'bad key fake-runpod-account-000' }, 401) });
  await assert.rejects(echo.get('pod1'), (e) => e.status === 401 && !e.message.includes('fake-runpod'));
  const odd = createRunpod({ token: 'x', fetchImpl: async () => json({}) });
  await assert.rejects(odd.get('pod1'), /unexpected answer/);
});

function fakeRunpod(status = 'EXITED') {
  const pod = { status, actions: [], fail: null,
    async get() { if (pod.fail?.get) throw pod.fail.get; return { status: pod.status }; },
    async action(id, action) {
      if (pod.fail?.action) throw pod.fail.action;
      pod.actions.push(`${action} ${id}`);
      pod.status = action === 'start' ? 'RUNNING' : 'EXITED';
    } };
  return pod;
}

async function podRig(pod, state) {
  const r = await rig({ host: pod });
  const account = r.vault.addKey({ name: 'runpod account', provider: 'runpod', secret: 'fake-runpod-account-0000000000' });
  r.vault.updateKey(r.k, { baseUrl: 'https://pod1-8000.proxy.runpod.net/v1' });
  r.vault.setServer(r.k, { ...cleanServerLink({ host: 'runpod', accountKeyId: account.id, podId: 'pod1' }, { key: r.vault.getKey(r.k), keys: r.vault.read().keys }), state });
  return r;
}

test('start waits for the pod and its model, and leaves the address alone', async () => {
  const pod = fakeRunpod();
  const r = await podRig(pod, 'stopped');
  await r.control.start(r.k);
  assert.deepEqual(pod.actions, ['start pod1']);
  assert.equal(r.server().state, 'running');
  assert.equal(r.vault.getKey(r.k).baseUrl, 'https://pod1-8000.proxy.runpod.net/v1');
  assert.equal(r.models.calls.at(-1)[0], 'https://pod1-8000.proxy.runpod.net/v1/models');
});

test('starting a pod that is already running sends no second start', async () => {
  const pod = fakeRunpod('RUNNING');
  const r = await podRig(pod, 'unknown');
  await r.control.start(r.k);
  assert.deepEqual(pod.actions, []);
  assert.equal(r.server().state, 'running');
});

test('a refused start shows RunPod\'s reason and stays stopped', async () => {
  const pod = fakeRunpod();
  pod.fail = { action: new HostError('RunPod answered 500: no GPU available', 500) };
  const r = await podRig(pod, 'stopped');
  await assert.rejects(r.control.start(r.k), /no GPU available/);
  assert.equal(r.server().state, 'stopped');
  assert.match(r.server().message, /no GPU available/);
});

test('stop needs no snapshot and is confirmed by the pod status', async () => {
  const pod = fakeRunpod('RUNNING');
  const r = await podRig(pod, 'running');
  await r.control.stop(r.k);
  assert.deepEqual(pod.actions, ['stop pod1']);
  assert.equal(r.server().state, 'stopped');
});

test('an idle pod is stopped after 20 minutes', async () => {
  const pod = fakeRunpod('RUNNING');
  const r = await podRig(pod, 'running');
  r.clock.t += 20 * 60_000;
  await r.control.idleTick();
  assert.deepEqual(pod.actions, ['stop pod1']);
  assert.deepEqual(r.notes, ['InfinityKeys: server stopped: Stopped my server after 20 idle minutes.']);
});

test('a stop RunPod does not carry out is reported as still billing', async () => {
  const pod = fakeRunpod('RUNNING');
  pod.fail = { action: new HostError('Could not reach RunPod (timeout).') };
  const r = await podRig(pod, 'running');
  await assert.rejects(r.control.stop(r.k), /timeout/);
  assert.equal(r.server().state, 'running');
  assert.match(r.server().message, /may be billing/);
});

test('reconcile follows the pod status', async () => {
  for (const [status, state] of [['RUNNING', 'running'], ['EXITED', 'stopped'], ['TERMINATED', 'stopped'], ['PROVISIONING', 'starting'], ['STARTING', 'starting'], ['ERROR', 'failed']]) {
    const r = await podRig(fakeRunpod(status), 'unknown');
    await r.control.reconcile();
    assert.equal(r.server().state, state, status);
  }
});

test('a pod has no snapshot button behind it, and needs an address to link', async () => {
  const r = await podRig(fakeRunpod('RUNNING'), 'running');
  await assert.rejects(r.control.saveSnapshot(r.k), /only for Thunder/i);
  assert.throws(() => cleanServerLink({ host: 'runpod', accountKeyId: 'a', podId: 'pod1' },
    { key: { id: 'k', provider: 'runpod' }, keys: [{ id: 'a', provider: 'runpod' }] }), /base URL/);
});

test('a refusal carries the reason RunPod gives, not just its heading', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ title: 'Bad Request', status: 400, detail: 'no free GPUs for rpa_made_up_token on this host' }), { status: 400 });
  await assert.rejects(createRunpod({ token: 'rpa_made_up_token', fetchImpl }).action('pod1', 'start'), (e) => {
    assert.equal(e.message, 'RunPod answered 400: no free GPUs for ••• on this host');
    return true;
  });
});
