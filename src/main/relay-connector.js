// This profile's connection to the relay: it proves who it is, answers the calls of connections approved here,
// and tells the relay what was removed. The relay is not trusted. What a connection may do comes from the vault,
// and nothing here may throw into the rest of the app: the gateway and the local MCP server must not notice.
import crypto from 'node:crypto';
import { plain } from '../core/approval-text.js';
import { addConnection, dropUnlinked, findConnection, identity, markLinked, removalDone, removeAllConnections, removeConnection, setRemote, touch } from '../core/remote-connections.js';
import { ERRORS, connectText, linkText, readCode, sign } from '../core/remote-protocol.js';
import { REMOTE_TOOLS } from '../core/remote-tools.js';
import { relayOrigin } from './relay-config.js';

const PING_MS = 60_000, SILENT_MS = 15_000, FETCH_MS = 10_000, STEADY_MS = 10_000;
const MAX_WAIT_S = 300;
const MAX_MESSAGE = 512 * 1024, MAX_REPLY = 64 * 1024;
const MAX_MESSAGES = 1200;               // a minute, twice what 10 busy connections need. Each one takes time from the gateway
const DAY_MS = 24 * 60 * 60_000;
const PER_MINUTE = 120, PER_DAY = 2000;  // twice what the relay allows, so this only stops a relay that doesn't count
const FORGOTTEN = 4404, REPLACED = 4409, FLOOD = -1;
const FLOOD_ATTEMPT = 7;                 // wait 64 to 128 s, so a flood can't start again in the same minute
const APP = { agent: 'app', agentLabel: 'InfinityKeys app', ok: true };
const TOOL_NAMES = new Set(REMOTE_TOOLS.filter(t => t.answeredBy === 'app').map(t => t.name));
const VIEW_TOOLS = new Set(REMOTE_TOOLS.filter(t => t.scope === 'ik:read').map(t => t.name));
const isConnectionId = (v) => typeof v === 'string' && /^c_[A-Za-z0-9_-]{22}$/.test(v);

const OVER = 'This connection request no longer works. Go back to the app you came from and connect again.';
const CHANGED = 'The request changed while it was open, so nothing was connected. Go back to the app you came from and connect again.';
const UNREACHABLE = 'InfinityKeys couldn’t reach its relay. Check your internet connection, then try again.';
const LOCKED = 'InfinityKeys is locked. Unlock it first.';
const REFUSALS = { over: OVER, refused: CHANGED, too_many: 'Too many tries. Wait a minute, then try again.', full: 'You already have 10 connections. Remove one first.',
  crowded: 'Your network has connected many new InfinityKeys profiles today. Try again tomorrow.' };
const refusal = (code) => Object.assign(new Error(Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : UNREACHABLE), { code });

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const HERE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const DETAILS = ['clientName', 'redirectHost', 'mayManage', 'expiresAt'];
const soundDetails = (d) => isRecord(d) && typeof d.clientName === 'string' && typeof d.redirectHost === 'string' && /^[\x21-\x7e]{1,255}$/.test(d.redirectHost)
  && typeof d.redirectIsLoopback === 'boolean' && typeof d.mayManage === 'boolean' && Number.isSafeInteger(d.expiresAt);

/** The body as JSON, unless there is more of it than any answer needs. */
async function readSmall(res) {
  const parts = []; let size = 0;
  for await (const chunk of res.body) { size += chunk.length; if (size > MAX_REPLY) throw new Error('too large'); parts.push(chunk); }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export function createRelayConnector({ getVault, isLocked, tools, host, appVersion, openExternal, audit, onChange, WebSocketImpl = WebSocket, fetchImpl = fetch, now = () => Date.now(), random = Math.random, timers = globalThis }) {
  const origin = relayOrigin(host);
  let phase = 'off', stopped = false;
  let ws = null, proven = false;         // the current socket, and whether it was sent our proof
  let attempt = 0, retry = null, silence = null, ping = null, steady = null;
  let lost = new Set();                  // linked here, unknown to the relay
  let shown = null, approving = null;    // the request on screen, and the connection being made from it
  let calledOff = null;                  // the connection being made when the person changed their mind
  let said = { minute: 0, count: 0 };    // what the relay sent in this minute, over all its sockets
  const calls = new Map();               // connection -> calls in this minute and this day

  const quietly = (fn) => { try { return fn(); } catch { return undefined; } };
  const changed = () => quietly(onChange);
  const record = (entry) => quietly(() => audit(entry));
  const remote = () => getVault().read().remote;
  const send = (sock, message) => quietly(() => {
    if ((sock.bufferedAmount || 0) > MAX_REPLY) return gone(FLOOD);
    sock.send(typeof message === 'string' ? message : JSON.stringify(message));
  });
  const setPhase = (next) => { if (phase !== next) { phase = next; changed(); } };
  const clear = (...ids) => ids.forEach(id => timers.clearTimeout(id));

  // ---------------------------------------------------------------- the socket

  /** Let go of the socket. Whatever it still does no longer counts. */
  function letGo(reason) {
    const old = ws; ws = null; proven = false;
    clear(retry, silence, ping, steady); retry = silence = ping = steady = null;
    if (!old) return;
    if (reason) send(old, { t: 'bye', reason });
    quietly(() => old.close(1000));
  }

  function connect() {
    letGo();
    try {
      const { profileId } = identity(getVault());
      const sock = ws = new WebSocketImpl(`${origin.replace(/^http/, 'ws')}/app?profile=${profileId}`);
      const mine = (fn) => (event) => { if (ws === sock) quietly(() => fn(event)); };
      sock.onmessage = mine(e => heard(sock, e.data));
      sock.onclose = mine(e => gone(e.code));
      sock.onerror = () => {};           // a close always follows
      silence = timers.setTimeout(mine(() => gone()), SILENT_MS);
      setPhase('connecting');
    } catch {
      letGo();
      gone();                            // couldn't open a socket or read the vault: wait and try again, like a drop
    }
  }

  function gone(code) {
    letGo();
    if (code === FORGOTTEN) return forgotten();
    if (code === FLOOD) attempt = Math.max(attempt, FLOOD_ATTEMPT);
    if (code === REPLACED) attempt = Infinity;   // another copy of this profile is connected: don't fight over the place
    const wait = Math.min(MAX_WAIT_S, 2 ** attempt++) * 1000 * (0.5 + random() / 2);
    retry = timers.setTimeout(() => { retry = null; quietly(connect); }, wait);
    setPhase('waiting');
  }

  /** The relay has nothing about this profile any more, so there is nobody to tell about removals and nothing to retry. */
  function forgotten() {
    getVault().mutate(({ remote: r }) => { r.connections = r.connections.filter(c => c.linked || c.id === approving); r.removals = []; });
    lost = new Set(remote().connections.filter(c => c.linked).map(c => c.id));
    phase = lost.size ? 'unlinked' : 'off'; changed();
  }

  /** Contact the relay only for a reason: a connection that is switched on, or a removal it has not confirmed. */
  function sync() {
    if (stopped) return;
    const r = remote();
    if (phase === 'unlinked') {
      if (r.removals.length) getVault().mutate(d => { d.remote.removals = []; });
      if (!r.connections.length) phase = 'off';
    } else if (!r.removals.length && !(r.on && r.connections.length)) {
      letGo('off'); attempt = 0; phase = 'off';
    } else if (phase === 'online') r.removals.forEach(connectionId => send(ws, { t: 'remove', connectionId }));
    else if (!ws && retry === null) connect();
    changed();
  }

  function tick(sock) {
    ping = timers.setTimeout(() => { if (ws === sock) quietly(() => tick(sock)); }, PING_MS);
    clear(silence); silence = timers.setTimeout(() => { if (ws === sock) quietly(gone); }, SILENT_MS);
    dropUnlinked(getVault(), { now: now() });
    if (remote().removals.length) sync();        // it may not have managed the last time
    send(sock, 'ping');
  }

  // ---------------------------------------------------------------- what the relay says

  function heard(sock, data) {
    const minute = Math.floor(now() / 60_000);
    if (said.minute !== minute) said = { minute, count: 0 };
    if (++said.count > MAX_MESSAGES) return gone(FLOOD);
    if (typeof data !== 'string') { if (data && Number(data.byteLength || data.length) > MAX_MESSAGE) return; return; }
    if (data.length > MAX_MESSAGE) return;
    if (data === 'pong') { clear(silence); silence = null; attempt = 0; return; }
    const m = JSON.parse(data);
    if (!isRecord(m)) return;
    if (m.t === 'challenge') return prove(sock, m);
    if (m.t === 'ready') return ready(sock, m);
    if (phase !== 'online') return;
    if (m.t === 'call') return void answer(sock, m).catch(() => {});
    if (typeof m.connectionId !== 'string') return;
    if (m.t === 'linked') { dropUnlinked(getVault(), { now: now() }); if (finished([m.connectionId])) changed(); return disown(sock, [m.connectionId]); }
    if (m.t === 'removed' && remote().removals.includes(m.connectionId)) { removalDone(getVault(), m.connectionId); sync(); }
  }

  function prove(sock, { challenge, v }) {
    if (proven || v !== 1 || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(challenge)) return;
    const { publicKey, privateKey } = identity(getVault());
    proven = true;
    send(sock, { t: 'hello', v: 1, publicKey, signature: sign(privateKey, connectText({ host, challenge })), appVersion, locked: !!isLocked() });
  }

  function ready(sock, { linked }) {
    if (!proven || phase !== 'connecting' || !Array.isArray(linked)) return;
    finished(linked);
    dropUnlinked(getVault(), { now: now() });    // only now: the relay just said which ones did finish
    lost = new Set(remote().connections.filter(c => c.linked && !linked.includes(c.id)).map(c => c.id));
    clear(silence); silence = null;              // only after those vault writes: if one throws, the 15 s timer still retries
    phase = 'online';
    ping = timers.setTimeout(() => { if (ws === sock) quietly(() => tick(sock)); }, PING_MS);
    steady = timers.setTimeout(() => { if (ws === sock) { steady = null; attempt = 0; } }, STEADY_MS);   // a stable connection starts the waits again
    sync();
    disown(sock, linked);
  }

  /** Says whether any of them was news. */
  function finished(ids) {
    const news = remote().connections.filter(c => !c.linked && ids.includes(c.id));
    news.forEach(c => markLinked(getVault(), c.id));
    return news.length > 0;
  }

  /** The relay has links this computer doesn't, such as one removed while it was being made. Nobody here could remove those later. */
  function disown(sock, ids) {
    const r = remote(), known = new Set([...r.connections.map(c => c.id), ...r.removals]);
    ids.filter(id => isConnectionId(id) && !known.has(id)).forEach(connectionId => send(sock, { t: 'remove', connectionId }));
  }

  // ---------------------------------------------------------------- calls

  /** Why this connection gets no answer, or null. */
  function shut(id) {
    const r = remote(), c = r.connections.find(x => x.id === id);
    return !c?.linked ? 'removed' : r.on ? null : 'off';
  }

  function tooMany(key) {
    const at = now(), seen = calls.get(key) || { minute: at, day: at, inMinute: 0, inDay: 0 };
    if (at - seen.minute >= 60_000) Object.assign(seen, { minute: at, inMinute: 0 });
    if (at - seen.day >= DAY_MS) Object.assign(seen, { day: at, inDay: 0 });
    calls.set(key, seen);
    if (++seen.inMinute > PER_MINUTE) return true;
    return ++seen.inDay > PER_DAY;       // each call that runs is a line in the audit trail, which has room for only so many
  }

  async function answer(sock, { id, connectionId, tool, args }) {
    if (typeof id !== 'string' || id.length > 100 || typeof connectionId !== 'string' || typeof tool !== 'string') return;
    const connection = findConnection(getVault(), connectionId);
    const reply = (r) => send(sock, { t: 'result', id, ...r });
    const refuse = (code) => ({ ok: false, code, message: ERRORS[code] });
    if (tooMany(connection ? connectionId : '')) return reply(refuse('too_many'));
    let r = shut(connectionId);
    if (r) r = refuse(r);
    else {
      try { r = await tools.run({ connection, tool, args, locked: !!isLocked(), viewWhileLocked: remote().viewWhileLocked }); } catch { r = refuse('failed'); }
      if (stopped) return;               // another profile may be open by now
      const since = shut(connectionId);
      if (since) r = refuse(since);
      else if (r.ok && isLocked() && !(VIEW_TOOLS.has(tool) && remote().viewWhileLocked)) r = refuse('locked');   // it locked meanwhile
    }
    record({ event: 'remote_call', agent: 'remote', agentLabel: `Remote: ${connection?.name || 'unknown connection'}`, tool: TOOL_NAMES.has(tool) ? tool : 'unknown', ok: r.ok, code: r.ok ? 'ok' : r.code });
    reply(r);
    if (r.ok && touch(getVault(), connectionId, { now: now() })) changed();
  }

  // ---------------------------------------------------------------- linking

  async function ask(path, body) {
    let res, answer;
    try {
      res = await fetchImpl(`${origin}${path}`, { redirect: 'error', signal: AbortSignal.timeout(FETCH_MS),
        ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
      answer = await readSmall(res);
    } catch { throw refusal('unreachable'); }
    if (!res.ok) throw refusal(String(answer?.error));
    return answer;
  }
  async function details(requestId) {
    const d = await ask(`/connect/request/${requestId}`);
    if (!soundDetails(d)) throw refusal('unreachable');
    return d;
  }

  /** What a person sees before they decide. Reading it changes nothing here. */
  async function readRequest(typed) {
    const requestId = readCode(typed, 10);
    if (!requestId) throw new Error('That code isn’t right. It has 10 letters and numbers.');
    const d = await details(requestId);
    if (stopped) throw refusal('over');
    shown = { ...d, requestId };
    return { requestId, clientName: plain(d.clientName, 60), redirectHost: d.redirectHost, redirectIsLoopback: HERE.test(d.redirectHost), mayManage: d.mayManage };
  }

  /** The person said yes to what is on screen. That is what gets signed, not whatever the relay says now. */
  async function approve(requestId, access) {
    const d = shown;
    if (stopped || approving || !d || d.requestId !== requestId) throw refusal('over');
    const wasOn = remote().on;
    if (Number.isSafeInteger(d.expiresAt) && now() >= d.expiresAt) throw refusal('over');
    if (access !== 'view' && !(access === 'manage' && d.mayManage)) throw new Error('This request allows View only.');
    const id = approving = `c_${crypto.randomBytes(16).toString('base64url')}`;
    try {
      const fresh = await details(requestId);
      if (stopped || calledOff === id) throw refusal('over');
      if (Number.isSafeInteger(d.expiresAt) && now() >= d.expiresAt) throw refusal('over');
      if (isLocked()) throw new Error(LOCKED);
      if (DETAILS.some(k => fresh[k] !== d[k])) throw refusal('refused');
      const vault = getVault(), { redirectHost, expiresAt } = d;
      const c = addConnection(vault, { id, name: d.clientName, redirectHost, access }, { now: now() });
      let finishCode;
      try {
        const { publicKey, privateKey } = identity(vault);
        const signature = sign(privateKey, linkText({ host, requestId, redirectHost, access, connectionId: id, expiresAt }));
        finishCode = readCode((await ask('/connect/approve', { requestId, publicKey, connectionId: id, access, redirectHost, expiresAt, signature }))?.finishCode, 16);
        if (!finishCode) throw refusal('unreachable');
      } catch (e) {
        if (stopped) throw e;            // the vault may be another profile's. This one drops the unfinished link by itself later
        removeConnection(vault, id);
        if (Object.hasOwn(REFUSALS, e.code)) removalDone(vault, id);   // a clear no: the relay kept nothing
        quietly(sync);
        throw e;
      }
      if (stopped) throw refusal('over');
      if (Number.isSafeInteger(d.expiresAt) && now() >= d.expiresAt) { removeConnection(vault, id); quietly(sync); throw refusal('over'); }
      if (isLocked() || calledOff === id || !findConnection(vault, id)) {
        removeConnection(vault, id); quietly(sync);
        throw isLocked() ? new Error(LOCKED) : refusal('over');
      }
      shown = null;
      if (wasOn && !remote().on) { removeConnection(vault, id); quietly(sync); throw refusal('over'); }
      setRemote(vault, { on: true });
      if (phase === 'unlinked') phase = 'off';
      record({ event: 'remote_approved', ...APP, connection: c.name, host: redirectHost, access });
      quietly(sync);
      await Promise.resolve().then(() => openExternal(`${origin}/connect/finish?request=${requestId}#${finishCode}`)).catch(() => {});   // the code can also be typed
      return { finishCode };
    } finally { approving = null; }
  }

  /** The person closed the window, or the app locked. A link being made right now ends too. */
  function cancel() { shown = null; calledOff = approving; }

  return {
    start() { stopped = false; quietly(sync); },
    /** reason: 'profile' or 'quit'. This one is finished: another profile gets its own. */
    stop(reason) { stopped = true; letGo(reason); phase = 'off'; },
    /** The computer woke up. The old socket is probably dead without knowing it. */
    wake() { if (stopped || phase === 'off' || phase === 'unlinked') return; letGo(); attempt = 0; phase = 'waiting'; quietly(sync); },
    lockChanged() { if (isLocked()) cancel(); if (phase === 'online') send(ws, { t: 'state', locked: !!isLocked() }); },
    sync() { quietly(sync); },
    readRequest, approve, cancel,
    remove(id) {
      const name = findConnection(getVault(), id)?.name;
      if (name === undefined) return;
      removeConnection(getVault(), id);
      record({ event: 'remote_removed', ...APP, connection: name }); quietly(sync);
    },
    removeAll() { removeAllConnections(getVault()); record({ event: 'remote_removed', ...APP, connection: 'all' }); quietly(sync); },
    setOn(on) { setRemote(getVault(), { on }); quietly(sync); },
    setViewWhileLocked(v) { setRemote(getVault(), { viewWhileLocked: v }); changed(); },
    status: () => phase,
    /** Connections made here that the relay no longer has. */
    lost: () => quietly(() => remote().connections.map(c => c.id).filter(id => lost.has(id))) || []
  };
}
