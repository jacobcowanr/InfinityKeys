// A server link: how InfinityKeys starts and stops the rented GPU server behind a saved key.
// Stored as key.server in the vault. It holds no secret: the account key is referenced by its id.
import { isPodKey } from '../renderer/pod-key.js';
import { isUncensored } from '../renderer/uncensored.js';
import { secretSafeUrl } from './net.js';

export const IDLE_DEFAULT = 20;   // minutes; 0 turns auto-stop off
export const SERVER_HOSTS = {
  thunder: { name: 'Thunder Compute', accountProvider: 'thundercompute' },
  runpod: { name: 'RunPod', accountProvider: 'runpod' }
};

// A linked server that is not up: never sent a request and never health-checked.
const DOWN = new Set(['stopped', 'starting', 'stopping']);
export const serverDown = (key) => DOWN.has(key?.server?.state);

/** A stopped server cannot be checked, so an earlier health result no longer applies. */
export const stoppedStatus = () => ({
  state: 'unchecked', checkedAt: new Date().toISOString(), httpStatus: null, latencyMs: null,
  message: 'Server stopped, so it was not checked.'
});

/** Providers whose own keys are account/console API keys (the catalog's "server" category).
 *  Their account keys carry no base URL, so one WITH a base URL is a model key for an
 *  instance of yours behind that address — checked there, never at the account console. */
export const SERVER_ACCOUNT_PROVIDERS = new Set(['vast', 'runpod', 'thundercompute', 'akash', 'salad', 'hyperstack', 'jarvislabs']);

const ipAddressHost = (url) => {
  try { return /^\d{1,3}(\.\d{1,3}){3}$/.test(new URL(url).hostname); } catch { return false; }
};

/** A RunPod account key (rpa_…): it belongs to RunPod's account API, never to a pod — even if a
 *  pod address was saved on its row by mistake. (isPodKey already excludes it; this is the same guard.) */
export const isRunPodAccountKey = (key) => String(key?.secret ?? '').startsWith('rpa_');

/** A key whose endpoint is a rented GPU server InfinityKeys controls: linked to one, at a
 *  Thunder or instance address, at a bare-IP instance address, or a RunPod pod's own key. */
export const serverControlled = (key) => !!key?.server || !!uuidFromAddress(key?.baseUrl) || isPodKey(key)
  || (!!key?.baseUrl && ((SERVER_ACCOUNT_PROVIDERS.has(key?.provider) && !isRunPodAccountKey(key)) || ipAddressHost(key.baseUrl)));

/** An uncensored model on your own server is only as reachable as that server, so it is never flagged as not working. */
export const serverUncensoredStatus = () => ({
  state: 'unchecked', checkedAt: new Date().toISOString(), httpStatus: null, latencyMs: null,
  message: 'Uncensored model on your own server, so it was not checked. It is used only while that server is running.'
});

/**
 * May a test prompt be sent to this key? A checked, working key, or an uncensored model on your own server, which is
 * left unchecked on purpose. Never one whose server is known to be down.
 */
export const canTestPrompt = (key) => !!key && !serverDown(key)
  && (key.status?.state === 'valid' || ((key.status?.state || 'unchecked') === 'unchecked' && isUncensored(key) && serverControlled(key)));

export const thunderAddress = (uuid, port) => `https://${uuid}-${port}.thundercompute.net/v1`;

/** { uuid, port } when the address is a Thunder forwarded port, else null. */
export function uuidFromAddress(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const m = /^([a-z0-9]+)-(\d{1,5})\.thundercompute\.net$/.exec(u.hostname);
  return u.protocol === 'https:' && m ? { uuid: m[1], port: Number(m[2]) } : null;
}

const whole = (v, min, max) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : null; };

/** Check and tidy a link for this key. Throws a message the user can act on. */
export function cleanServerLink(input, { key, keys }) {
  const host = SERVER_HOSTS[input?.host];
  if (!host) throw new Error('Choose Thunder Compute or RunPod.');
  if (!key || !['custom', 'runpod'].includes(key.provider)) throw new Error('Only a Custom or RunPod key can be linked to a server.');
  if (isRunPodAccountKey(key)) throw new Error('A RunPod account key cannot be linked as a model key. Save the pod\'s model key separately.');
  if (input.accountKeyId === key.id) throw new Error('A key cannot be its own account key. Save the server\'s model key and your account key separately.');
  const account = (keys || []).find(k => k.id === input.accountKeyId);
  if (!account || account.provider !== host.accountProvider || isPodKey(account)) throw new Error(`Choose a saved ${host.name} account key.`);

  const port = whole(input.port ?? 8000, 1, 65535);
  if (!port || port === 22) throw new Error('Enter a port between 1 and 65535 (not 22).');
  const idleMinutes = whole(input.idleMinutes ?? IDLE_DEFAULT, 0, 1440);
  if (idleMinutes === null) throw new Error('Idle minutes must be a whole number from 0 (off) to 1440.');

  const link = { host: input.host, accountKeyId: account.id, state: 'unknown', idleMinutes, message: '', port };
  if (input.host === 'runpod') {
    const podId = String(input.podId || '').trim();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(podId)) throw new Error('Enter the pod ID (letters, numbers and dashes).');
    if (!key.baseUrl) throw new Error('Set this key\'s base URL to the pod\'s address first (Edit).');
    const safe = secretSafeUrl(key.baseUrl);
    if (!safe.ok) throw new Error(`This key's base URL cannot carry a secret: ${safe.reason}.`);
    return { ...link, podId };
  }

  const snapshotName = String(input.snapshotName || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,80}$/.test(snapshotName)) throw new Error('Enter a snapshot name (letters, numbers, spaces, dots, dashes or underscores).');
  const gpuType = String(input.gpuType || '').trim();
  const numGpus = whole(input.numGpus, 1, 16);
  const cpuCores = whole(input.cpuCores, 1, 256);
  const diskGb = whole(input.diskGb, 1, 10_000);
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(gpuType) || !numGpus || !cpuCores || !diskGb) {
    throw new Error('Enter the GPU type, GPU count, CPU cores and disk size in GB.');
  }
  const uuid = /^[A-Za-z0-9-]{1,64}$/.test(String(input.uuid || '')) ? String(input.uuid) : null;
  return { ...link, snapshotName, snapshotAt: null, uuid, gpuType, numGpus, cpuCores, diskGb };
}

/** The link to store when the user saves the Link server dialog (new or edited). */
export function linkFor(key, input, keys) {
  const address = uuidFromAddress(key?.baseUrl);
  const old = key?.server;
  // The tracked ID is newer than the address while a server is starting; once it is gone, the address is the better guess.
  const uuid = old?.uuid && old.state !== 'stopped' ? old.uuid : address?.uuid || old?.uuid;
  const link = cleanServerLink({ ...input, uuid, port: input.port || address?.port }, { key, keys });
  // One key per server: with two, one key's idle stop would delete the server the other is using.
  const same = (k) => k.server?.host === link.host && (link.host === 'runpod' ? k.server.podId === link.podId : !!link.uuid && k.server.uuid === link.uuid);
  const other = (keys || []).find(k => k.id !== key.id && same(k));
  if (other) throw new Error(`${other.name} is already linked to this server. Unlink it first.`);
  return { ...link, snapshotAt: old && old.snapshotName === link.snapshotName ? old.snapshotAt ?? null : null };
}

/** A link brought in from a backup: auto-stop off and state unknown until this computer has looked. */
export const disarmServer = (key) => (key?.server ? { ...key, server: { ...key.server, idleMinutes: 0, state: 'unknown', message: '' } } : key);
