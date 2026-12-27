// Dedicated keys for connected agents, frameworks and workflow tools (the presets in workflow-connections.js). One
// preset can be connected more than once: the first connection's id is the preset's own, later ones add ~ and a number.
// The vault only keeps a hash of a unique key, so the
// key itself is held here, in memory, from Connect until it is copied once. A key nobody copied is revoked: when it
// has waited too long, and when the app locks, quits, changes profile or restarts the gateway.
import crypto from 'node:crypto';
import { Vault } from '../core/vault.js';
import { limitsOf } from '../core/members.js';
import { WORKFLOW_TOOLS, workflowSnippet, checkWorkflowConnection } from '../core/workflow-connections.js';
import { maskKey } from '../core/agents.js';

export const HOLD_MS = 10 * 60_000;

/** vault, gateway, profile: functions returning what is open now. copySecret clears the clipboard later; copyText doesn't. */
export function createWorkflowKeys({ vault, gateway, profile, portBusy = () => false, requireUnlock, copySecret, copyText, audit, lastRequests, changed = () => {}, check = checkWorkflowConnection, holdMs = HOLD_MS, now = Date.now }) {
  const pending = new Map();
  const toolFor = id => {
    const [, tool] = /^([a-z0-9-]+)(?:~[0-9a-f]{6})?$/.exec(String(id)) || [], t = WORKFLOW_TOOLS.find(x => x.id === tool);
    if (!t) throw new Error('Unknown workflow tool.');
    return t;
  };
  const address = () => `http://127.0.0.1:${gateway().port}`;
  const saved = () => vault().getSettings().workflowConnections || {};
  const save = (id, entry) => vault().updateSettings({ workflowConnections: { ...saved(), [id]: entry } });
  const forgetSaved = id => { const { [id]: _, ...rest } = saved(); vault().updateSettings({ workflowConnections: rest }); };
  const note = (event, id, scoped, extra = {}) => audit({ event, agent: 'app', agentLabel: 'InfinityKeys app', scopedKeyId: scoped.id, label: scoped.label, client: id, ok: true, ...extra });
  const activeKey = keyId => { const s = keyId && vault().findScopedKey(keyId); return s && s.id === keyId && !s.revokedAt ? s : null; };
  const revokeKey = (id, keyId) => { const s = activeKey(keyId); if (s) { vault().revokeScopedKey(s.id); note('scoped_key_revoked', id, s); } };

  /** Forget a key nobody copied, and revoke it. Never throws: locking and quitting must go on. */
  function drop(id) {
    const p = pending.get(id); if (!p) return;
    pending.delete(id); clearTimeout(p.timer); p.key = '';
    if (p.profile !== profile()) return;   // its vault is closed; record() revokes it when that profile opens again
    try { revokeKey(id, p.keyId); forgetSaved(id); } catch {}
  }
  /** The held key, if it still belongs to the gateway and profile that are open. */
  function held(id) {
    const p = pending.get(id);
    if (p && (p.gateway !== gateway() || p.profile !== profile() || !p.gateway?.running)) { drop(id); return null; }
    return p || null;
  }
  /** The tool's current key record, or null. One that was never copied can't be in use, so it is revoked. */
  function record(id) {
    const entry = saved()[id], scoped = activeKey(entry?.keyId);
    if (!scoped) return null;
    if (!entry.copiedAt && !held(id)) { try { revokeKey(id, scoped.id); forgetSaved(id); } catch {} return null; }
    return { entry, scoped };
  }
  function status(id, last) {
    toolFor(id);
    const r = record(id); if (!r) return { state: 'none', lastUsedAt: null, lastRequest: null };
    if (held(id)) return { state: 'ready_to_copy', lastUsedAt: null, lastRequest: null, expiresAt: held(id).expiresAt };
    const e = (last || lastRequests([r.scoped.id]))[r.scoped.id], lastUsedAt = r.scoped.lastUsedAt || null;
    // A refused request (over budget, not an allowed model) proves the tool is connected, so say why it failed.
    const lastRequest = e ? { at: e.at, ok: !!e.ok, status: e.status ?? null, reason: e.event === 'blocked' ? e.reason || null : null } : null;
    if (r.scoped.expiresAt && Date.parse(r.scoped.expiresAt) <= now()) return { state: 'expired', lastUsedAt, lastRequest };
    return { state: lastRequest ? (lastRequest.ok ? 'used' : 'failing') : lastUsedAt ? 'used' : 'waiting', lastUsedAt, lastRequest };
  }
  async function runTest(id, p) {
    let result;
    try { result = await check({ baseUrl: p.baseUrl, key: p.key, gateway: p.gateway, portBusy: portBusy(), data: vault().read(), limits: limitsOf(activeKey(p.keyId) || {}), route: toolFor(id).route }); }
    catch { result = { status: 'unreachable' }; }
    if (pending.get(id) === p) note('connection_tested', id, { id: p.keyId, label: p.label }, { ok: result.status === 'ready', reason: result.status });
    return { status: result.status };
  }

  return {
    drop,
    dropAll() { for (const id of [...pending.keys()]) drop(id); },
    status,
    list() {
      const running = !!gateway()?.running, baseUrl = running ? address() : '';
      const ids = Object.keys(saved()), last = lastRequests(ids.map(id => saved()[id]?.keyId).filter(Boolean));
      const show = (id, t) => {
        const s = status(id, last), r = s.state === 'none' ? null : record(id);
        return { ...t, ...workflowSnippet(t.id, { baseUrl: baseUrl || 'http://127.0.0.1:8790', key: r?.scoped.hint || 'ik-••••••••' }), ...s, ...(r ? { keyId: r.scoped.id, name: r.entry.name || t.name } : {}) };
      };
      const connections = [];
      for (const id of ids) {
        let t; try { t = toolFor(id); } catch { continue; }   // saved by another version
        const c = show(id, t);
        if (c.state !== 'none') connections.push({ ...c, id, tool: t.id });
      }
      return { running, baseUrl, tools: WORKFLOW_TOOLS.map(t => ({ ...show(t.id, t), name: t.name })), connections };
    },
    /** Makes the tool's own key and checks the gateway accepts it. The key is never returned, only what the page may show. */
    // id: that connection. tool instead of id: another connection of a preset, beside the ones it already has.
    // name and limits are optional; a replaced key keeps the ones it had.
    async connect({ id, tool: preset, name = '', limits, replace = false } = {}) {
      if (id === undefined && preset !== undefined) { const t = toolFor(preset); id = record(t.id) ? `${t.id}~${crypto.randomBytes(3).toString('hex')}` : t.id; }
      const tool = toolFor(id), g = gateway();
      if (!g?.running) throw new Error('Start the gateway first.');
      const old = record(id);
      if (old && replace !== true) throw new Error('This tool already has a key. Replace it or revoke it first.');
      // Everything that can be refused is checked before the old key stops working.
      const allowed = Vault.scopedLimits(limits || (old ? limitsOf(old.scoped) : {}));
      if (allowed.expiresAt && Date.parse(allowed.expiresAt) <= now()) throw new Error('The expiry date has passed. Change the limits first.');
      name = String(name || old?.entry.name || '').trim().slice(0, 60);
      const taken = l => vault().listScopedKeys().some(s => !s.revokedAt && s.id !== old?.scoped.id && s.label.toLowerCase() === l.toLowerCase());
      let label = name || `Workflow: ${tool.name}`;
      if (name && taken(label)) throw new Error('Another active key already has this name. Pick a different one.');
      for (let n = 2; taken(label); n++) { name = `${tool.name} ${n}`; label = `Workflow: ${name}`; }
      drop(id);
      if (old) revokeKey(id, old.scoped.id);
      const { key, scoped } = vault().createScopedKey({ label, client: tool.id, ...allowed });
      const p = { key, keyId: scoped.id, label: scoped.label, baseUrl: address(), gateway: g, profile: profile(), expiresAt: now() + holdMs };
      p.timer = setTimeout(() => { if (pending.get(id) === p) { drop(id); changed(); } }, holdMs); p.timer.unref?.();
      pending.set(id, p);
      try { save(id, { keyId: scoped.id, createdAt: new Date(now()).toISOString(), copiedAt: null, ...(name ? { name } : {}) }); }
      catch (e) { drop(id); throw e; }
      note('scoped_key_created', id, scoped);
      const test = await runTest(id, p);
      if (held(id) !== p) throw new Error('The active lock changed. Try again.');
      return { id, ...workflowSnippet(tool.id, { baseUrl: p.baseUrl, key: maskKey(key) }), test, expiresAt: p.expiresAt };
    },
    /** part 'address' holds no secret. 'secret' works once: the key alone for n8n's password field, else the whole setup. */
    async copy({ id, part } = {}) {
      const tool = toolFor(id);
      if (!['secret', 'address'].includes(part)) throw new Error('Unknown part.');
      if (part === 'address') {
        if (!gateway()?.running) throw new Error('Start the gateway first.');
        await copyText(`${address()}/v1`); return true;
      }
      const p = held(id), gone = () => new Error('This key is no longer held here. Replace it to copy a new one.');
      if (!p || !activeKey(p.keyId)) throw gone();
      await requireUnlock('copy a connection key');
      if (held(id) !== p) throw gone();
      await copySecret(tool.id === 'n8n' ? p.key : workflowSnippet(tool.id, { baseUrl: p.baseUrl, key: p.key }).text);
      if (held(id) !== p) throw gone();   // locked while copying: that key has been revoked
      save(id, { ...saved()[id], copiedAt: new Date(now()).toISOString() });
      pending.delete(id); clearTimeout(p.timer); p.key = '';
      note('secret_access', id, { id: p.keyId, label: p.label }, { reason: 'copied connection key' });
      return true;
    },
    async test({ id } = {}) {
      toolFor(id);
      const p = held(id);
      return p ? runTest(id, p) : { status: 'key_forgotten' };
    },
    revoke({ id } = {}) {
      toolFor(id);
      const entry = saved()[id];
      drop(id);
      if (entry) { revokeKey(id, entry.keyId); forgetSaved(id); }
      return true;
    }
  };
}
