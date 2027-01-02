// Start, stop, snapshot and watch the server behind a linked key.
//
// The rules that protect money and data:
//  - a Thunder instance is deleted only when a READY snapshot of the linked name exists;
//  - one link never gets a second instance (the new ID is saved the moment it is known);
//  - "stopped" is shown only after the host's own list says so;
//  - when something is unclear, say the server may be billing and change nothing else.
import { createThunder } from './hosts/thunder.js';
import { createRunpod } from './hosts/runpod.js';
import { SERVER_HOSTS, stoppedStatus, thunderAddress, isRunPodAccountKey } from './server-link.js';
import { keyDestinationConfirmed } from './providers.js';
import { isPodAddress } from '../renderer/pod-key.js';
import { secretSafeUrl, fetchSameOrigin, REDIRECT_REFUSED } from './net.js';
import { home } from './paths.js';
import fs from 'node:fs';
import path from 'node:path';

const MIN = 60_000;
const START_LIMIT = 20 * MIN;
const DELETE_LIMIT = 5 * MIN;
const SNAPSHOT_LIMIT = 60 * MIN;
const POLL = 10_000;
const SNAPSHOT_POLL = 30_000;

const isReady = (s) => s.status === 'READY';
const POD_OFF = new Set(['EXITED', 'TERMINATED']);
const POD_STATE = { RUNNING: 'running', EXITED: 'stopped', TERMINATED: 'stopped', PROVISIONING: 'starting', STARTING: 'starting', ERROR: 'failed' };
const checkWebsite = (host) => `Check the ${SERVER_HOSTS[host].name} website: a server may have been created.`;
const sentence = (s) => String(s).replace(/\.?$/, '.');
const STARTING_NOTE = 'Not running yet. It may be billing.';
const STRAY = 'Another server';   // prefix of both stray-server messages
const CHECK_WEBSITE = /^Check the .* website: a server may have been created\./;
const NO_FREE_GPU = /free GPU/i;   // RunPod's refusal when the stopped pod's own machine is full
const price = (n) => (n === null ? 'an unknown price' : `$${n.toFixed(2)} an hour`);

export function createServerControl({
  getVault, use, fetchImpl = fetch, now = () => Date.now(),
  sleep = (ms) => new Promise(r => setTimeout(r, ms)),
  hostFor = null, notify = () => {}, onChange = () => {}
}) {
  const ops = new Map();   // keyId -> { kind, promise, cancelled }
  const warned = new Map();   // keyId -> last use at the time of the warning (one warning per idle spell)
  const accountTail = new Map();   // Thunder accountKeyId -> last mutation, so positional IDs cannot shift under another key

  function withThunderAccount(accountKeyId, fn) {
    const prev = accountTail.get(accountKeyId) || Promise.resolve();
    let release;
    const held = new Promise(r => { release = r; });
    accountTail.set(accountKeyId, prev.then(() => held, () => held));
    return prev.then(fn, fn).finally(release);
  }

  const adapterFor = hostFor || ((link, token) => (link.host === 'runpod' ? createRunpod : createThunder)({ token, fetchImpl }));

  /** Everything one operation works with. The vault is read once, so a profile switch cannot move it elsewhere. */
  function open(vault, keyId) {
    const key = vault.getKey(keyId);
    if (!key?.server) throw new Error('This key is not linked to a server.');
    const account = vault.getKey(key.server.accountKeyId);
    if (!account) throw new Error('The account key for this server is gone. Link the server again.');
    // The account key may have been edited since it was linked: never send another company's key to this host.
    const wanted = SERVER_HOSTS[key.server.host];
    if (account.provider !== wanted.accountProvider) throw new Error(`${account.name} is no longer a ${wanted.name} account key. Link the server again.`);
    const host = adapterFor(key.server, account.secret);
    return {
      vault, keyId, host,
      key: () => vault.getKey(keyId),
      link: () => vault.getKey(keyId)?.server,
      set(patch) {
        vault.patchServer(keyId, patch);
        if (patch.state === 'stopped') vault.setStatus(keyId, stoppedStatus());
        onChange(keyId);
      },
      instance: async (uuid) => (await host.list()).find(i => i.uuid === uuid) || null
    };
  }

  /** Repeat `check` until it returns something. Errors are retried until the deadline unless fatal. null when cancelled. */
  async function waitFor(check, { deadline, every, op, late, fatal = () => false }) {
    let last = null;
    for (;;) {
      if (op?.cancelled) return null;
      try { const v = await check(); if (v) return v; last = null; } catch (e) { if (fatal(e)) throw e; last = e; }
      if (now() >= deadline) throw last || new Error(late);
      await sleep(every);
    }
  }

  function run(kind, keyId, fn) {
    const current = ops.get(keyId);
    if (current?.kind === kind) return current.promise;
    if (current) return Promise.reject(new Error(`Wait: this server is still busy (${current.kind}).`));
    const lock = path.join(home(), `server-${keyId}.lock`);
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); }
    catch { return Promise.reject(new Error('Wait: this server is still busy (another InfinityKeys process).')); }
    const op = { kind, cancelled: false };
    ops.set(keyId, op);
    op.promise = (async () => fn(open(getVault(), keyId), op))().finally(() => { ops.delete(keyId); try { fs.rmSync(lock, { force: true }); } catch {} onChange(keyId); });
    return op.promise;
  }

  /** Instances on this account that no link in this vault tracks (started on the website, for example). */
  const strays = (vault, instances) => {
    const tracked = new Set(vault.read().keys.map(k => k.server?.uuid).filter(Boolean));
    return instances.filter(i => !tracked.has(i.uuid));
  };

  /** Some key in this vault is linked to this pod. */
  const podTracked = (vault, podId) => vault.read().keys.some(k => k.server?.podId === podId);

  /** A start that Stop interrupted: say it may be up, so it never sits at "Starting" if the stop then fails. */
  function cancelled(s, what) {
    use.touch(s.keyId);
    s.set({ state: 'failed', message: `Start cancelled. The ${what} may be billing.` });
    return { cancelled: true };
  }

  // ---- start ----------------------------------------------------------------
  async function startThunder(s, op, { anyway = false } = {}) {
    const { host, keyId, vault } = s;
    const link = s.link();
    const deadline = now() + START_LIMIT;
    s.set({ message: '' });
    let uuid = link.uuid;
    const existing = uuid ? await s.instance(uuid) : null;
    if (existing) {
      s.set({ state: 'starting' });
    } else {
      const ready = (await host.snapshots()).filter(x => x.name === link.snapshotName && isReady(x));
      if (!ready.length) throw new Error(`No ready snapshot named ${link.snapshotName}. Save one first.`);
      const stray = anyway ? null : strays(vault, await host.list())[0];
      if (stray) {
        const message = `${STRAY} (${stray.uuid}) is running on this Thunder Compute account, so none was started. Check the Thunder Compute website. To use that one, put its address in this key and choose Edit link.`;
        s.set({ state: 'stopped', message });
        throw new Error(message);
      }
      s.set({ state: 'starting', uuid: null });
      try {
        ({ uuid } = await host.create({
          snapshotName: link.snapshotName, gpuType: link.gpuType, numGpus: link.numGpus, cpuCores: link.cpuCores,
          diskGb: Math.max(link.diskGb, ...ready.map(x => x.minimumDiskSizeGb || 0))
        }));
      } catch (e) {
        const refused = e.status >= 400 && e.status < 500;
        s.set(refused ? { state: 'stopped', message: e.message } : { state: 'failed', message: `${checkWebsite('thunder')} (${e.message})` });
        throw e;
      }
      s.set({ uuid });
    }
    try {
      const late = 'The server was not ready within 20 minutes';
      const inst = await waitFor(async () => { const i = await s.instance(uuid); return i?.status === 'RUNNING' ? i : null; }, { deadline, every: POLL, op, late });
      if (!inst) return cancelled(s, 'server');
      if (!inst.httpPorts.includes(link.port)) {
        await withThunderAccount(s.link().accountKeyId, async () => {
          const fresh = await s.instance(uuid);
          if (fresh && !fresh.httpPorts.includes(link.port)) await host.addPort(fresh.id, link.port);
        });
      }
      const base = thunderAddress(uuid, link.port);
      vault.updateKey(keyId, { baseUrl: base });
      if (!(await waitForModel(s, base, { deadline, op, late }))) return cancelled(s, 'server');
      return finishStart(s);
    } catch (e) {
      use.touch(keyId);
      s.set({ state: 'failed', message: `${sentence(e.message)} The server may be billing.` });
      throw e;
    }
  }

  const waitForModel = async (s, base, opts) => {
    const key = s.key();
    if (!keyDestinationConfirmed(key)) throw new Error('Not checked: confirm this key’s destination before sending the credential.');
    if (isRunPodAccountKey(key)) throw new Error('A RunPod account key cannot be sent to a model server.');
    const url = `${String(base || '').replace(/\/+$/, '')}/models`;
    const safe = secretSafeUrl(url);
    if (!safe.ok) throw new Error(`Not checking the model: ${safe.reason}.`);
    return waitFor(async () => {
      const res = await fetchSameOrigin(fetchImpl, url, {
        headers: { Authorization: `Bearer ${key.secret}` }, signal: AbortSignal.timeout(POLL)
      });
      await res.body?.cancel().catch(() => {});
      return res.ok;
    }, { ...opts, every: POLL, fatal: (e) => e?.code === REDIRECT_REFUSED });
  };

  function finishStart(s, message = '') {
    use.touch(s.keyId);
    s.set({ state: 'running', message });
    s.vault.setStatus(s.keyId, { state: 'unchecked', message: 'Server started', checkedAt: null, httpStatus: null });
    return { state: 'running' };
  }

  /**
   * The pod's machine is full: make the same pod on another machine and point the key at it. The old pod stays, stopped.
   * Returns the new pod's ID, or null when Stop was pressed first. When anything is unclear, nothing is made.
   */
  async function movePod(s, op, refusal, { anyway }) {
    const { host, keyId, vault } = s;
    const { podId } = s.link();
    const base = s.key().baseUrl;
    const address = `https://${podId}-`;
    const stay = (why) => {
      const message = `${sentence(refusal.message)} ${sentence(why)}`;
      s.set({ state: 'stopped', message });
      throw new Error(message);
    };
    if (!isPodAddress(base) || !base.startsWith(address)) stay('This key\'s address is not the pod\'s own, so the pod was not copied to another machine');
    let copy;
    try {
      copy = await host.copyOf(podId);
      const up = anyway ? null : (await host.list()).find(p => p.id !== podId && p.name === copy.body.name && !POD_OFF.has(p.status) && !podTracked(vault, p.id));
      if (up) throw new Error(`Another pod with the same name (${up.id}) is already on, so no new one was made. Check the RunPod website`);
    } catch (e) { stay(e.message); }
    if (op.cancelled) { s.set({ state: 'stopped', message: '' }); return null; }

    s.set({ message: 'That machine is full. Starting the same pod on another one.' });
    let made;
    try {
      made = await host.create(copy.body);
    } catch (e) {
      if (e.status >= 400 && e.status < 500) stay(e.message);
      s.set({ state: 'failed', message: `${checkWebsite('runpod')} (${e.message})` });
      throw e;
    }
    s.set({ podId: made.id });   // first, so the new pod is never lost track of
    vault.updateKey(keyId, { baseUrl: base.replace(address, `https://${made.id}-`), notes: (s.key().notes || '').replaceAll(podId, made.id) });
    if (made.cost === null || made.cost > copy.cost + 0.001) await stopDearer(s, made, copy.cost);
    return made.id;
  }

  /** The new pod costs more than the old one did: stop it, so the user decides. Always throws. */
  async function stopDearer(s, made, was) {
    const change = `The new pod costs ${price(made.cost)} instead of ${price(was)}`;
    const off = async () => POD_OFF.has((await s.host.get(made.id)).status);
    try {
      await waitFor(async () => {
        if (await off()) return true;
        await s.host.action(made.id, 'stop');
        return off();
      }, { deadline: now() + DELETE_LIMIT, every: POLL, late: 'RunPod has not confirmed the stop' });
    } catch (e) {
      use.touch(s.keyId);
      s.set({ state: 'failed', message: `${change} and did not stop. ${sentence(e.message)} It may be billing.` });
      throw e;
    }
    const message = `${change}, so it was stopped. Press Start to use it at that price.`;
    s.set({ state: 'stopped', message });
    throw new Error(message);
  }

  async function startRunpod(s, op, { anyway = false } = {}) {
    const { host, keyId } = s;
    let { podId } = s.link();
    let deadline = now() + START_LIMIT;
    let note = '';
    let { status } = await host.get(podId);
    s.set({ state: 'starting', message: '' });
    if (status !== 'RUNNING' && POD_STATE[status] !== 'starting') {
      try {
        await host.action(podId, 'start');
      } catch (e) {
        // Refused (no GPU free, for example) or just unanswered? The pod's own status settles it.
        const after = await host.get(podId).catch(() => null);
        if (!after || !POD_OFF.has(after.status)) {
          use.touch(keyId);
          s.set({ state: 'failed', message: `${sentence(e.message)} The pod may be billing.` });
          throw e;
        }
        if (!NO_FREE_GPU.test(e.message)) { s.set({ state: 'stopped', message: e.message }); throw e; }
        note = `Moved to a new pod because the old machine was full. The old pod (${podId}) is still on RunPod, stopped.`;
        podId = await movePod(s, op, e, { anyway });
        if (!podId) return { cancelled: true };
        deadline = now() + START_LIMIT;   // a new pod downloads everything again
      }
    }
    try {
      const late = 'The pod was not ready within 20 minutes';
      if (!(await waitFor(async () => (await host.get(podId)).status === 'RUNNING', { deadline, every: POLL, op, late }))) return cancelled(s, 'pod');
      if (!(await waitForModel(s, s.key().baseUrl, { deadline, op, late }))) return cancelled(s, 'pod');
      return finishStart(s, note);
    } catch (e) {
      use.touch(keyId);
      s.set({ state: 'failed', message: `${sentence(e.message)} The pod may be billing.` });
      throw e;
    }
  }

  // ---- stop -----------------------------------------------------------------
  async function stopThunder(s, { auto, idleFor }) {
    const { host, keyId } = s;
    const link = s.link();
    if (!link.uuid) throw new Error(`InfinityKeys does not know this server's ID. Check the ${SERVER_HOSTS.thunder.name} website.`);
    if (!(await s.instance(link.uuid))) { s.set({ state: 'stopped', message: '' }); return { state: 'stopped', already: true }; }

    const snaps = await host.snapshots();
    const saving = link.savingSnapshot;
    if (saving && now() - saving.at < SNAPSHOT_LIMIT && (!snaps.some(x => x.name === saving.name) || snaps.some(x => x.name === saving.name && !isReady(x)))) {
      throw new Error('A snapshot is still being saved, so the server was not deleted. Stop it when the snapshot is ready.');
    }
    if (!snaps.some(x => x.name === link.snapshotName && isReady(x))) {
      const e = new Error(`No ready snapshot named ${link.snapshotName}, so the server was not deleted.`);
      e.code = 'NO_SNAPSHOT';
      throw e;
    }

    const before = link.state;
    s.set({ state: 'stopping', message: '' });   // the gateway sends nothing new from here on
    // A request may have arrived while we were asking the host: an automatic stop then stands down.
    if (auto && !idleFor(keyId)) { s.set({ state: before }); return { skipped: 'busy' }; }
    try {
      await withThunderAccount(link.accountKeyId, async () => {
        const inst = await s.instance(link.uuid);
        if (inst) await host.remove(inst.id);
      });
      await waitFor(async () => !(await s.instance(link.uuid)),
        { deadline: now() + DELETE_LIMIT, every: POLL, late: `${SERVER_HOSTS.thunder.name} has not confirmed the delete` });
    } catch (e) {
      s.set({ state: 'running', message: `${sentence(e.message)} The server may be billing.` });
      throw e;
    }
    s.set({ state: 'stopped', message: '' });
    return { state: 'stopped' };
  }

  async function stopRunpod(s, { auto, idleFor }) {
    const { host, keyId } = s;
    const { podId, state: before } = s.link();
    if (POD_OFF.has((await host.get(podId)).status)) { s.set({ state: 'stopped', message: '' }); return { state: 'stopped', already: true }; }
    s.set({ state: 'stopping', message: '' });
    if (auto && !idleFor(keyId)) { s.set({ state: before }); return { skipped: 'busy' }; }
    try {
      await host.action(podId, 'stop');
      await waitFor(async () => POD_OFF.has((await host.get(podId)).status),
        { deadline: now() + DELETE_LIMIT, every: POLL, late: 'RunPod has not confirmed the stop' });
    } catch (e) {
      s.set({ state: 'running', message: `${sentence(e.message)} The pod may be billing.` });
      throw e;
    }
    s.set({ state: 'stopped', message: '' });
    return { state: 'stopped' };
  }

  const idleFor = (minutes) => (keyId) => use.inFlight(keyId) === 0 && now() - use.lastUsed(keyId) >= minutes * MIN;

  function stop(keyId, { auto = false } = {}) {
    const current = ops.get(keyId);
    if (current?.kind === 'start') {
      // Stopping a server that is still starting: end the start first, then delete what it made.
      current.cancelled = true;
      return current.promise.catch(() => {}).then(() => stop(keyId, { auto }));
    }
    if (current?.kind === 'snapshot') return Promise.reject(new Error('A snapshot is still being saved, so the server was not deleted. Stop it when the snapshot is ready.'));
    return run('stop', keyId, (s) => (s.link().host === 'runpod' ? stopRunpod : stopThunder)(s, { auto, idleFor: idleFor(s.link().idleMinutes) }));
  }

  // ---- snapshot -------------------------------------------------------------
  async function snapshotThunder(s) {
    const { host } = s;
    const link = s.link();
    if (link.host !== 'thunder') throw new Error('Snapshots are only for Thunder Compute servers.');
    const inst = link.uuid ? await s.instance(link.uuid) : null;
    if (inst?.status !== 'RUNNING') throw new Error('Start the server before saving a snapshot.');
    const stamp = new Date(now()).toISOString().replace(/\D/g, '').slice(0, 12);
    const name = `${link.snapshotName.replace(/-\d{12}$/, '')}-${stamp}`;
    s.set({ savingSnapshot: { name, at: now() }, message: 'Saving a snapshot…' });
    try {
      await withThunderAccount(link.accountKeyId, async () => {
        const fresh = await s.instance(link.uuid);
        if (fresh?.status !== 'RUNNING') throw new Error('Start the server before saving a snapshot.');
        await host.saveSnapshot(fresh.id, name);
      });
      const done = await waitFor(async () => (await host.snapshots()).find(x => x.name === name && isReady(x)),
        { deadline: now() + SNAPSHOT_LIMIT, every: SNAPSHOT_POLL, late: 'The snapshot was not ready within 60 minutes' });
      s.set({ snapshotName: name, snapshotAt: done.createdAt ?? now(), savingSnapshot: null, message: '' });
      return { snapshotName: name };
    } catch (e) {
      s.set({ savingSnapshot: null, message: sentence(e.message) });
      throw e;
    }
  }

  // ---- reconcile: show what the host really has -------------------------------
  async function reconcileThunder(s) {
    const { host, keyId, vault } = s;
    const [instances, snaps] = [await host.list(), await host.snapshots()];
    if (ops.has(keyId)) return;   // an operation began while we were asking; its word is newer
    let link = s.link();
    if (!link) return;

    const saving = link.savingSnapshot;
    if (saving && snaps.some(x => x.name === saving.name && isReady(x))) s.set({ snapshotName: saving.name, savingSnapshot: null, message: '' });
    link = s.link();
    const made = snaps.filter(x => x.name === link.snapshotName && isReady(x) && x.createdAt).map(x => x.createdAt);
    const newest = made.length ? Math.max(...made) : null;
    if (newest !== null && newest !== link.snapshotAt) s.set({ snapshotAt: newest });

    if (!link.uuid) {
      if (link.state === 'starting') s.set({ state: 'failed', message: checkWebsite('thunder') });
      return;
    }
    const inst = instances.find(i => i.uuid === link.uuid);
    if (!inst) {
      const stray = strays(vault, instances)[0];
      const note = stray ? `${STRAY} (${stray.uuid}) is running on this Thunder Compute account. Check the website: it may be billing.` : '';
      if (link.state !== 'stopped') s.set({ state: 'stopped', message: note });
      else if (note ? link.message !== note : link.message?.startsWith(STRAY)) s.set({ message: note });
      return;
    }
    if (inst.status !== 'RUNNING') {
      // Not up yet, or stuck: the idle clock runs, so it is still stopped if nothing comes of it.
      if (link.state !== 'starting') { use.touch(keyId); s.set({ state: 'starting', message: STARTING_NOTE }); }
      return;
    }
    if (link.state !== 'running') { use.touch(keyId); s.set({ state: 'running', message: '' }); }
    const base = thunderAddress(link.uuid, link.port);
    if (inst.httpPorts.includes(link.port) && s.key().baseUrl !== base) vault.updateKey(keyId, { baseUrl: base });
  }

  async function reconcileRunpod(s) {
    const { host, keyId } = s;
    const { status } = await host.get(s.link().podId);
    const state = POD_STATE[status];
    if (ops.has(keyId) || !state || !s.link() || s.link().state === state) return;
    if (state === 'running' || state === 'starting') use.touch(keyId);
    // "A server may have been created" is about another pod than this one, so this pod's status does not settle it.
    if (state === 'stopped' && CHECK_WEBSITE.test(s.link().message || '')) return s.set({ state });
    s.set({ state, message: state === 'failed' ? 'RunPod reports an error for this pod. It may be billing.' : state === 'starting' ? STARTING_NOTE : '' });
  }

  async function reconcile() {
    const vault = getVault();
    for (const k of vault.read().keys) {
      if (!k.server || ops.has(k.id)) continue;
      try { await (k.server.host === 'runpod' ? reconcileRunpod : reconcileThunder)(open(vault, k.id)); } catch { /* host unreachable: keep what we had */ }
    }
  }

  // ---- idle auto-stop -------------------------------------------------------
  // "starting" with no operation running (ops are skipped below) is a start this app no longer drives.
  const canBeUp = (link) => link.state === 'running' || (['failed', 'starting'].includes(link.state) && !!(link.uuid || link.podId));

  function warnOnce(keyId, title, body) {
    const spell = use.lastUsed(keyId);
    if (warned.get(keyId) === spell) return;
    warned.set(keyId, spell);
    notify(title, body);
  }

  /** Once a minute: stop every server that has been idle long enough. Never throws. */
  async function idleTick() {
    let keys;
    try { keys = getVault().read().keys; } catch { return; }
    await Promise.all(keys.map(async (k) => {
      const link = k.server;
      if (!link || !(link.idleMinutes > 0) || !canBeUp(link) || ops.has(k.id) || !idleFor(link.idleMinutes)(k.id)) return;
      try {
        const r = await stop(k.id, { auto: true });
        if (r?.state === 'stopped' && !r.already) notify('InfinityKeys: server stopped', `Stopped ${k.name} after ${link.idleMinutes} idle minutes.`);
      } catch (e) {
        warnOnce(k.id, 'InfinityKeys: server still billing', e.code === 'NO_SNAPSHOT'
          ? `${k.name} is idle but has no ready snapshot, so it is still running and billing.`
          : `Could not stop ${k.name}: ${sentence(e.message)} It will try again.`);
      }
    }));
  }

  return {
    start: (keyId, opts) => run('start', keyId, (s, op) => (s.link().host === 'runpod' ? startRunpod(s, op, opts) : startThunder(s, op, opts))),
    stop,
    saveSnapshot: (keyId) => run('snapshot', keyId, snapshotThunder),
    reconcile,
    idleTick,
    busy: (keyId) => ops.has(keyId)
  };
}
