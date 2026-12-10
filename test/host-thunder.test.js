// Thunder Compute API calls, against a recording fake fetch. Made-up IDs and a fake token only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThunder } from '../src/core/hosts/thunder.js';

const BASE = 'https://api.thundercompute.com:8443/v1';
function fake(responses = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, redirect: init.redirect, body: init.body ? JSON.parse(init.body) : undefined });
    const [status, body] = responses[url.replace(BASE, '')] || [200, {}];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return { calls, host: createThunder({ token: 'fake-token', fetchImpl }) };
}

test('list turns the object keyed by id into instances', async () => {
  const { calls, host } = fake({ '/instances/list': [200, { 1: { uuid: 'abc', status: 'RUNNING', httpPorts: [8000], gpuType: 'A6000', numGpus: '1', cpuCores: '6', storage: 100 } }] });
  assert.deepEqual(await host.list(), [{ id: '1', uuid: 'abc', status: 'RUNNING', httpPorts: [8000], gpuType: 'A6000', numGpus: 1, cpuCores: 6, storage: 100 }]);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, `${BASE}/instances/list`);
  assert.equal(calls[0].headers.Authorization, 'Bearer fake-token');
  assert.equal(calls[0].redirect, 'error');
});

test('snapshots are returned as listed', async () => {
  const { host } = fake({ '/snapshots/list': [200, [{ id: 's1', name: 'qwen', status: 'READY', minimumDiskSizeGb: 100, createdAt: 1 }]] });
  assert.deepEqual(await host.snapshots(), [{ name: 'qwen', status: 'READY', minimumDiskSizeGb: 100, createdAt: 1000 }]);   // Thunder answers in seconds
});

test('create restores the named snapshot with the saved hardware', async () => {
  const { calls, host } = fake({ '/instances/create': [200, { uuid: 'new1', identifier: 0 }] });
  assert.deepEqual(await host.create({ snapshotName: 'qwen', gpuType: 'A6000', numGpus: 1, cpuCores: 6, diskGb: 100 }), { uuid: 'new1' });
  assert.deepEqual([calls[0].method, calls[0].url], ['POST', `${BASE}/instances/create`]);
  assert.deepEqual(calls[0].body, { template: 'qwen', gpu_type: 'a6000', num_gpus: 1, cpu_cores: 6, disk_size_gb: 100 });
});

test('a create answer without an ID is an error, not a silent success', async () => {
  const { host } = fake({ '/instances/create': [200, { message: 'ok' }] });
  await assert.rejects(host.create({ snapshotName: 'qwen', gpuType: 'a6000', numGpus: 1, cpuCores: 6, diskGb: 100 }), /did not return/);
});

test('ports, delete and snapshot use the documented paths', async () => {
  const { calls, host } = fake();
  await host.addPort('2', 8000);
  await host.remove('2');
  await host.saveSnapshot('2', 'qwen-202601010000');
  assert.deepEqual(calls.map(c => [c.method, c.url.replace(BASE, ''), c.body]), [
    ['PATCH', '/instances/2/ports', { add_ports: [8000] }],
    ['POST', '/instances/2/delete', undefined],
    ['POST', '/snapshots/create', { instanceId: '2', name: 'qwen-202601010000' }]
  ]);
});

test('errors name the host and status and never carry the account key', async () => {
  const { host } = fake({ '/instances/list': [401, { message: 'bad token fake-token' }] });
  await assert.rejects(host.list(), e => e.status === 401 && /Thunder Compute/.test(e.message) && !e.message.includes('fake-token'));
  const down = createThunder({ token: 'fake-token', fetchImpl: async () => { throw new TypeError('fetch failed fake-token'); } });
  await assert.rejects(down.list(), e => /Could not reach Thunder Compute/.test(e.message) && !e.message.includes('fake-token'));
});

test('a list that is not a list is an error, so nothing is mistaken for "no servers"', async () => {
  const { host } = fake({ '/instances/list': [200, '<html>maintenance</html>'], '/snapshots/list': [200, { message: 'x' }] });
  await assert.rejects(host.list(), /unexpected answer/);
  await assert.rejects(host.snapshots(), /unexpected answer/);
});

test('an account with no instances is empty, whichever way it is written', async () => {
  for (const body of [{}, []]) {
    const { host } = fake({ '/instances/list': [200, body] });
    assert.deepEqual(await host.list(), []);
  }
});
