// An in-memory Thunder account and a vault with one linked server. Made-up IDs and fake keys only.
import { tempHome } from './helpers.js';

export function fakeThunder() {
  const host = {
    instances: [], snaps: [], created: 0, createArgs: [], removed: [], ports: [], saved: [],
    fail: {},          // method name -> Error to throw
    keepOnRemove: false,
    on: {},            // method name -> hook run before the method answers
  };
  const step = async (name) => { await host.on[name]?.(); if (host.fail[name]) throw host.fail[name]; };
  Object.assign(host, {
    async list() { await step('list'); return host.instances.map(i => ({ ...i, httpPorts: [...i.httpPorts] })); },
    async snapshots() { await step('snapshots'); return host.snaps.map(s => ({ ...s })); },
    async create(args) {
      await step('create');
      host.created++; host.createArgs.push(args);
      host.instances.push({ id: String(host.instances.length), uuid: `new${host.created}`, status: 'RUNNING', httpPorts: [] });
      return { uuid: `new${host.created}` };
    },
    async addPort(id, port) { await step('addPort'); host.ports.push([id, port]); host.instances.find(i => i.id === id).httpPorts.push(port); },
    async remove(id) { await step('remove'); host.removed.push(id); if (!host.keepOnRemove) host.instances = host.instances.filter(i => i.id !== id); },
    async saveSnapshot(id, name) { await step('saveSnapshot'); host.saved.push([id, name]); host.snaps.push({ name, status: 'PENDING', minimumDiskSizeGb: 100, createdAt: 2 }); }
  });
  return host;
}

export const ready = (name = 'qwen', extra = {}) => ({ name, status: 'READY', minimumDiskSizeGb: 100, createdAt: 1, ...extra });
export const instance = (uuid = 'abc123', extra = {}) => ({ id: '0', uuid, status: 'RUNNING', httpPorts: [8000], ...extra });

/** A fresh vault + controller around `host`. `linkPatch` changes the stored link. */
export async function rig({ host = fakeThunder(), linkPatch = {} } = {}) {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { cleanServerLink } = await import('../src/core/server-link.js');
  const { createUse } = await import('../src/core/server-use.js');
  const { createServerControl } = await import('../src/core/server-control.js');
  const vault = new Vault().init();
  const account = vault.addKey({ name: 'thunder account', provider: 'thundercompute', secret: 'fake-thunder-account-0000000000' });
  const k = vault.addKey({ name: 'my server', provider: 'custom', secret: 'fake-model-key-0000000000', baseUrl: 'https://abc123-8000.thundercompute.net/v1' }).id;
  const link = cleanServerLink({ host: 'thunder', accountKeyId: account.id, snapshotName: 'qwen', gpuType: 'a6000', numGpus: 1, cpuCores: 6, diskGb: 100, uuid: 'abc123' },
    { key: vault.getKey(k), keys: vault.read().keys });
  vault.setServer(k, { ...link, ...linkPatch });
  const clock = { t: Date.parse('2026-01-02T03:04:00Z') };
  const now = () => clock.t;
  const use = createUse({ now });
  const notes = [];
  const models = { calls: [], status: 200 };
  const control = createServerControl({
    getVault: () => vault, use, now, hostFor: () => host,
    sleep: async (ms) => { clock.t += ms; await new Promise(r => setImmediate(r)); },
    notify: (title, body) => notes.push(`${title}: ${body}`),
    fetchImpl: async (url, init) => { models.calls.push([url, init.headers.Authorization]); return new Response('{}', { status: models.status }); }
  });
  return { host, vault, k, use, control, clock, notes, models, server: () => vault.getKey(k).server };
}
