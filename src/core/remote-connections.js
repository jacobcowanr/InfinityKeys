// The connections this profile approved for the relay, and the key pair that proves to the relay which profile it is.
// Both stay in the encrypted vault and on this computer: a backup never holds them, and a restore never takes them from a file.
// This list decides who gets an answer. The relay's own copy does not count.
import { plain } from './approval-text.js';
import { newIdentity, profileIdOf } from './remote-protocol.js';

export const MAX_CONNECTIONS = 10;
const LINK_MS = 10 * 60_000;             // how long a person has to finish a link
const TOUCH_MS = 5 * 60_000;             // every save rewrites the whole vault

export const emptyRemote = () => ({ on: false, viewWhileLocked: false, publicKey: '', privateKey: '', connections: [], removals: [] });

/** Take connections off the list, and remember to tell the relay. */
function drop(d, gone) {
  const r = d.remote;
  const ids = r.connections.filter(gone).map(c => c.id);
  r.connections = r.connections.filter(c => !ids.includes(c.id));
  r.removals = [...new Set([...r.removals, ...ids])];
  if (!r.connections.length) r.viewWhileLocked = false;   // it was allowed for these, not for whatever is connected next
}
const unfinished = (now) => (c) => !c.linked && now - Date.parse(c.createdAt) >= LINK_MS;

/** This profile's key pair, made on first use. The private key never leaves the main process. */
export function identity(vault) {
  let { publicKey, privateKey } = vault.read().remote;
  if (!publicKey) ({ publicKey, privateKey } = vault.mutate(d => (d.remote.publicKey ? d.remote : Object.assign(d.remote, newIdentity()))));
  return { profileId: profileIdOf(publicKey), publicKey, privateKey };
}

export function addConnection(vault, { id, name, redirectHost, access }, { now = Date.now() } = {}) {
  if (!/^c_[A-Za-z0-9_-]{22}$/.test(String(id))) throw new Error('This connection has no valid ID.');
  if (access !== 'view' && access !== 'manage') throw new Error('Pick what this connection may do.');
  if (typeof redirectHost !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(redirectHost)) throw new Error('This connection has no valid address.');
  const made = { id, name: plain(name, 60) || redirectHost, redirectHost, access, createdAt: new Date(now).toISOString(), lastUsedAt: null, linked: false };
  return vault.mutate(d => {
    drop(d, unfinished(now));
    const r = d.remote;
    if (r.connections.some(c => c.id === id) || r.removals.includes(id)) throw new Error('This connection was already used.');
    if (r.connections.length >= MAX_CONNECTIONS) throw new Error(`You already have ${MAX_CONNECTIONS} connections. Remove one first.`);
    r.connections.push(made);
    return { ...made };
  });
}

export const findConnection = (vault, id) => vault.read().remote.connections.find(c => c.id === id) || null;

/** The relay says the other app finished signing in. */
export const markLinked = (vault, id) => vault.mutate(d => { const c = d.remote.connections.find(x => x.id === id); if (c) c.linked = true; });

/** Says whether it saved anything: a busy connection is noted once in a while, not on every call. */
export function touch(vault, id, { now = Date.now() } = {}) {
  const seen = findConnection(vault, id);
  if (!seen || (seen.lastUsedAt && now - Date.parse(seen.lastUsedAt) < TOUCH_MS)) return false;
  vault.mutate(d => { const c = d.remote.connections.find(x => x.id === id); if (c) c.lastUsedAt = new Date(now).toISOString(); });
  return true;
}

/** It stops working here at once. The ID waits in removals until the relay confirms. */
export const removeConnection = (vault, id) => vault.mutate(d => drop(d, c => c.id === id));
/** For a caller that is already inside a vault write (Remove all data). */
export const clearConnections = (d) => drop(d, () => true);
export const removeAllConnections = (vault) => vault.mutate(clearConnections);
export const removalDone = (vault, id) => vault.mutate(d => { d.remote.removals = d.remote.removals.filter(x => x !== id); });

/** Links nobody finished. The relay may already have its half, so it is told too. */
export function dropUnlinked(vault, { now = Date.now() } = {}) {
  if (vault.read().remote.connections.some(unfinished(now))) vault.mutate(d => drop(d, unfinished(now)));
}

export const setRemote = (vault, { on, viewWhileLocked } = {}) => vault.mutate(d => {
  if (on !== undefined) d.remote.on = on === true;
  if (viewWhileLocked !== undefined) d.remote.viewWhileLocked = viewWhileLocked === true;
});

/** What the page may see: no keys. */
export function publicRemote(vault) {
  const { on, viewWhileLocked, connections } = vault.read().remote;
  return { on, viewWhileLocked, connections: connections.map(({ id, name, redirectHost, access, createdAt, lastUsedAt, linked }) => ({ id, name, redirectHost, access, createdAt, lastUsedAt, linked })) };
}
