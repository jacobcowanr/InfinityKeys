// The tools a remote connection may use. This is the whole list: nothing else in the app can be reached through the relay.
// Every answer is built by naming its fields, so something added to the vault later stays here until it is named.
// Left out on purpose: status messages (providers sometimes repeat part of a key), notes, tags, purposes, addresses, member names.
import crypto from 'node:crypto';
import { z } from 'zod';
import { Vault, STATES, chainHolder, vaultSecrets } from './vault.js';
import { CLOUD_FIELDS } from './cloud.js';
import { OAUTH_FIELDS } from './oauth.js';
import { PASSPHRASE_REQUIRED } from './crypto.js';
import { profileId } from './paths.js';
import { isRetired, regLabel } from './lifecycle.js';
import { healthReport } from './health.js';
import { usageSummary } from './usage.js';
import { dueKeys } from './reminders.js';
import { gatewayDoctor } from './gateway-doctor.js';
import { loadProviders } from './providers.js';
import { checkAllKeys } from './checker.js';
import { createApprovalLimiter } from './gateway.js';
import { plain } from './approval-text.js';
import { ERRORS } from './remote-protocol.js';

const MAX_ANSWER_BYTES = 256 * 1024;
const CHECK_ANSWER_MS = 15_000;          // the relay waits 20 s
const CHECK_EVERY_MS = 5 * 60_000;
const RESULT_KEEP_MS = 10 * 60_000;
const RESULT_KEEP = 50;
const ASK_MAX = 5, ASK_WINDOW_MS = 10 * 60_000;   // half of what the app allows everyone, so remote asks can't use it all up
const MIN_SECRET = 8;                    // a shorter whole secret is hidden only when it stands alone as a word
const PIECE = 12;                        // this much of a secret in a row is hidden too

const universal = z.number().int().min(1).max(3).optional().describe('Universal key 1, 2 or 3 (default 1)');
const none = z.strictObject({});
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const REMOTE_TOOLS = [
  { name: 'connection_status', title: 'Connection status', scope: 'ik:read', answeredBy: 'relay', annotations: READ, schema: none,
    description: 'Check whether InfinityKeys is reachable, locked or offline, and what this connection may do. Call this first when another tool fails.' },
  { name: 'list_keys', title: 'List keys', scope: 'ik:read', answeredBy: 'app', annotations: READ,
    schema: z.strictObject({ provider: z.string().max(100).optional().describe('Only this provider ID, for example groq'), state: z.enum(STATES).optional().describe('Only keys in this health state') }),
    description: 'List the saved API keys by name, with provider, health and place in the fallback chain. Never returns a key\'s secret.' },
  { name: 'health_report', title: 'Health report', scope: 'ik:read', answeredBy: 'app', annotations: READ, schema: none,
    description: 'Summarize key health: counts, fallback chain risks, keys that need replacing, and what the local gateway served in the last 24 hours.' },
  { name: 'get_fallback_chain', title: 'Get fallback chain', scope: 'ik:read', answeredBy: 'app', annotations: READ, schema: z.strictObject({ universal }),
    description: 'Show the keys behind a universal key, in the order the gateway tries them.' },
  { name: 'usage_summary', title: 'Usage summary', scope: 'ik:read', answeredBy: 'app', annotations: READ,
    schema: z.strictObject({ period: z.enum(['today', 'month', 'all']).optional().describe('Default: today') }),
    description: 'Requests, tokens and estimated cost in US dollars, by provider, model and key.' },
  { name: 'key_reminders', title: 'Key reminders', scope: 'ik:read', answeredBy: 'app', annotations: READ,
    schema: z.strictObject({ withinDays: z.number().int().min(0).max(365).optional().describe('How many days ahead to look. Default: the app\'s setting') }),
    description: 'List keys that expire soon or are due to be replaced.' },
  { name: 'gateway_doctor', title: 'Gateway check', scope: 'ik:read', answeredBy: 'app', annotations: READ, schema: none,
    description: 'Check whether the local gateway responds, how many keys in the fallback chain are usable, and whether a spending cap is blocking requests.' },
  { name: 'list_free_providers', title: 'List free providers', scope: 'ik:read', answeredBy: 'app', annotations: READ,
    schema: z.strictObject({ category: z.string().max(60).optional().describe('For example llm, search or media'), query: z.string().max(100).optional().describe('Words to look for in the name or free tier') }),
    description: 'List providers with a free tier and where to sign up. "unverified" marks a community-listed company nobody has reviewed: prompts and the key pass through it. Free tiers change, so confirm on the provider\'s site.' },
  { name: 'check_all_keys', title: 'Check all keys', scope: 'ik:manage', answeredBy: 'app', annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }, schema: none,
    description: 'Test every key with its provider and save the results. Runs at most once every 5 minutes. If finished is false, the rest continues in the app: call list_keys a little later.' },
  { name: 'set_fallback_chain', title: 'Change fallback chain', scope: 'ik:manage', answeredBy: 'app', annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    schema: z.strictObject({
      entries: z.array(z.strictObject({ key: z.string().min(1).max(300).describe('Key ID from list_keys, or its exact name if no other key has it'),
        model: z.string().regex(/^[\x21-\x7e]*$/).max(120).optional().describe('Model ID. Leave out for the provider\'s default') })).min(1).max(12).describe('The whole new chain, in order'),
      universal }),
    description: 'Ask to replace a fallback chain. Nothing changes until the person clicks Allow in InfinityKeys on their computer. Returns a requestId right away: pass it to get_change_result.' },
  { name: 'get_change_result', title: 'Get change result', scope: 'ik:manage', answeredBy: 'app', annotations: READ,
    schema: z.strictObject({ requestId: z.string().min(1).max(60) }),
    description: 'See what happened to a change you asked for: waiting_for_approval, allowed, denied, timed_out, refused, failed or unknown. Results are kept for 10 minutes.' }
];
// The approval window grows with its text. More rows than this would push its buttons off a small laptop's screen.
const WINDOW_ROWS = 32, ADDRESS_ROWS = 1;   // for the change, and for an ordinary address above it
/** Rows a line takes there. Widths measured on macOS, in points and rounded up; a word that doesn't fit starts a new row. */
const widthOf = (text) => [...text].reduce((n, c) => n + (/[mwMW@%]/.test(c) ? 12.5 : /[A-Z0-9]/.test(c) ? 10 : /[ijl.,:;'|]/.test(c) ? 4.5 : /[a-z ()/_-]/.test(c) ? 7.4 : 13), 0);
function rowsOf(line) {
  let rows = 1, used = 0;
  for (const word of line.split(' ')) {
    const w = widthOf(word);
    if (used && used + 4 + w > 402) { rows++; used = w; } else used += (used ? 4 : 0) + w;
    while (used > 402) { rows++; used -= 402; }
  }
  return rows;
}
const BY_NAME = new Map(REMOTE_TOOLS.map(t => [t.name, t]));

/** The published list. The relay serves a copy of it (docs/remote-tools.json). */
export function remoteToolsContract() {
  return { version: 1, tools: REMOTE_TOOLS.map(({ name, title, description, scope, answeredBy, annotations, schema }) => {
    const { $schema, ...inputSchema } = z.toJSONSchema(schema);
    return { name, title, description, scope, answeredBy, annotations, inputSchema };
  }) };
}

/** Everything in the vault that must never leave, longest first so a secret inside a longer one can't leave its tail behind. */
function secretsIn(d) {
  const pick = (list, defs) => (list || []).flatMap(x => defs.filter(f => f.secret || f.partial).map(f => x.fields?.[f.id]));
  const all = [...vaultSecrets(d).map(s => s.value), ...d.keys.flatMap(k => (k.history || []).map(h => h.secret)),
    ...pick(d.credentials, CLOUD_FIELDS), ...pick(d.oauthTokens, OAUTH_FIELDS),
    ...(d.chatgptPlan?.accounts || []).flatMap(a => [a.accessToken, a.refreshToken, a.idToken]), d.settings.alerts?.webhookUrl, d.settings.composioApiKey, d.remote?.privateKey];
  return [...new Set(all)].filter(s => typeof s === 'string' && s.length > 0).sort((a, b) => b.length - a.length);
}

/** Every run of PIECE characters in them. A web address counts by its long parts only: the rest is in ordinary addresses too. */
function piecesOf(secrets) {
  const pieces = new Set();
  for (const s of secrets) if (s.length >= PIECE) {
    for (const run of s.includes('://') ? s.split(/[^\w+=-]+/) : [s]) for (let i = 0; i + PIECE <= run.length; i++) pieces.add(run.slice(i, i + PIECE));
  }
  return pieces;
}

/** Fields a person can type into. The shorter-whole-secret rule runs only on these: in fixed values such as health
 *  states, dates, IDs or provider IDs a common word would be blanked out, showing that it is a secret. */
const TYPED = new Set(['name', 'environment', 'issues']);

/** The last pass over an answer: a secret, or a piece of one, that someone used in a name or a model goes out as [hidden].
 *  Whole secrets of MIN_SECRET or more are hidden anywhere, every PIECE characters in a row of them even across punctuation,
 *  and a shorter whole secret only when it stands alone as a word in typed text, so ordinary words stay readable. */
function hide(answer, secrets) {
  const whole = secrets.filter(s => s.length >= MIN_SECRET), short = secrets.filter(s => s.length < MIN_SECRET);
  const pieces = piecesOf(secrets), isWord = (c) => c !== undefined && /[A-Za-z0-9]/.test(c);
  const clean = (text, typed) => {
    let out = '';
    for (let i = 0; i < text.length;) {
      const s = whole.find(w => text.startsWith(w, i));
      if (s) { out += '[hidden]'; i += s.length; continue; }
      if (pieces.has(text.slice(i, i + PIECE))) {
        i += PIECE;
        while (i < text.length && pieces.has(text.slice(i - PIECE + 1, i + 1))) i++;
        out += '[hidden]'; continue;
      }
      const word = typed && short.find(w => text.startsWith(w, i) && !isWord(text[i - 1]) && !isWord(text[i + w.length]));
      if (word) { out += '[hidden]'; i += word.length; continue; }
      out += text[i++];
    }
    return out;
  };
  const walk = (v, typed) => (typeof v === 'string' ? clean(v, typed) : Array.isArray(v) ? v.map(x => walk(x, typed)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, TYPED.has(k))])) : v);
  return walk(answer, false);
}

const stop = (code) => Object.assign(new Error(code), { code });
const usage = (b) => ({ requests: b.requests, inputTokens: b.tokensIn, outputTokens: b.tokensOut, cost: Number((b.cost || 0).toFixed(4)) });
const orNull = (v) => v ?? null;
const sameChain = (a, b) => a.length === b.length && a.every((c, i) => c.keyId === b[i].keyId && (c.model || '') === (b[i].model || ''));

/** onChange: called after a tool saved something the app's window shows. */
export function createRemoteTools({ vault, approver, limiter = createApprovalLimiter(), audit = () => {}, onChange = () => {}, now = Date.now, checkAll = checkAllKeys, fetchImpl = fetch }) {
  let lastCheck = -Infinity, asks = [];  // when the approval window was opened for a remote connection
  const results = new Map();             // requestId -> { connectionId, state, reason, at }

  /** Forget old results. One that is still waiting is always kept. */
  function tidy() {
    const settled = [...results].filter(([, r]) => r.state !== 'waiting_for_approval');
    settled.forEach(([id, r], i) => { if (now() - r.at >= RESULT_KEEP_MS || settled.length - i > RESULT_KEEP) results.delete(id); });
  }

  /** What the person is asked to allow, or null when the new order can't be shown whole: a cut-off one could hide an entry. */
  function changeLines(d, slot, next, current, address) {
    const byId = new Map(d.keys.map(k => [k.id, k])), removed = current.filter(c => !next.some(n => n.keyId === c.keyId));
    // Names stay whole while there is room. The model is the caller's own text, so it is never shortened.
    for (const max of [80, 40, 24]) {
      const short = (k) => { const n = plain(k.name, 80); return n.length > max ? `${n.slice(0, max - 1).trim()}…` : n; };
      const label = (id) => {
        const k = byId.get(id);
        if (!k) return 'A key that was deleted';
        const twin = d.keys.some(x => x.id !== id && short(x) === short(k));
        return `${short(k)}${twin ? `, ${regLabel(k.regNo) || k.id}` : ''} (${plain(k.provider, 40)})`;
      };
      const lines = [`Access goes to: ${address}`, `New order for universal key ${slot}:`, ...next.map((c, i) => `${i + 1}. ${label(c.keyId)}, ${c.model ? `model ${c.model}` : 'default model'}`)];
      let room = WINDOW_ROWS + ADDRESS_ROWS - lines.reduce((n, l) => n + rowsOf(l), 0);
      if (room < 0) continue;
      if (!removed.length) return lines;
      const names = [];
      for (const c of removed) { const l = label(c.keyId); if ((room -= rowsOf(l)) < 0) break; names.push(l); }
      const rest = removed.length - names.length;
      return [...lines, `Removed from the chain (${removed.length}):`, ...names, ...(rest ? [`And ${rest} more. Only the keys in the new order stay.`] : [])];
    }
    return null;
  }

  /** Write the change only if this is still the profile, the connection, the chain and the keys the person was shown. */
  function applyChange({ profile, connectionId, slot, current, next, keys }) {
    vault.mutate(d => {
      const holder = chainHolder(d, slot);
      // The window can outlive the connection it was for: a removal, a switch-off or a downgrade cancels it.
      const allowed = d.remote.on && d.remote.connections.some(c => c.id === connectionId && c.linked && c.access === 'manage');
      const same = profileId() === profile && allowed && sameChain(holder.chain, current) && keys.every(was => {
        const k = d.keys.find(x => x.id === was.id);
        return k && k.name === was.name && k.updatedAt === was.updatedAt && !isRetired(k) && Vault.chainable(k);
      });
      if (!same) throw stop('changed');
      holder.chain = next;
    });
  }

  async function decide(id, info, change, slot) {
    const set = (state, reason) => {
      if (profileId() === change.profile) try { audit({ event: 'approval', agent: 'remote', agentLabel: `Remote: ${info.requester}`, action: info.action, ok: state === 'allowed', reason: state }); } catch { /* a full disk changes nothing here */ }       // back in as the newest, so refusals that came in meanwhile can't push it out
      const r = { ...results.get(id), state, reason, at: now() };
      results.delete(id); results.set(id, r);
    };
    let answer; let broke = false;
    try { answer = await approver(info); } catch { broke = true; }
    const approved = answer === true || answer?.approved === true;
    const why = String(answer?.reason || '');
    limiter.finish(info, approved, slot);   // a slot replaced by a local request belongs to that request now
    if (broke) return set('failed', 'InfinityKeys could not ask for approval.');
    if (!approved) return /timed out/i.test(why) ? set('timed_out', 'Nobody answered in time.')
      : /locked/i.test(why) ? set('refused', 'InfinityKeys was locked.')
      : /replaced/i.test(why) ? set('refused', 'Another request on this computer replaced it.')
      : /failed/i.test(why) ? set('failed', 'InfinityKeys could not ask for approval.') : set('denied', 'The person clicked Deny.');
    try { applyChange(change); set('allowed', 'The fallback chain was changed.'); }
    catch (e) { return set('failed', e?.code === 'changed' ? 'The chain or a key changed while the request was open. Nothing was changed.' : 'InfinityKeys could not save the change.'); }
    onChange();
  }

  const handlers = {
    list_keys({ provider, state }, d) {
      const position = new Map(d.chain.map((c, i) => [c.keyId, i + 1]));
      return { keys: d.keys.map(k => ({ id: k.id, name: k.name, provider: k.provider, environment: k.environment || '', lifecycle: k.lifecycle || 'active',
        state: k.status?.state || 'unchecked', checkedAt: orNull(k.status?.checkedAt), inChain: position.has(k.id), chainPosition: orNull(position.get(k.id)) }))
        .filter(k => (!provider || k.provider === provider) && (!state || k.state === state)) };
    },
    health_report(_args, d) {
      const { generatedAt, counts: c, issues, chain, brokenKeys, gateway24h: g } = healthReport(vault, d);
      return { generatedAt,
        counts: { total: c.total, valid: c.valid, invalid: c.invalid, rate_limited: c.rate_limited, no_credits: c.no_credits, provider_down: c.provider_down, error: c.error, unchecked: c.unchecked, retired: c.retired },
        issues,
        chain: chain.map(x => ({ position: x.position, name: orNull(x.name), provider: orNull(x.provider), model: x.model || '', state: orNull(x.state) })),
        needReplacing: brokenKeys.map(k => ({ name: k.name, provider: k.provider, state: k.state, chainPosition: k.chainPosition })),
        gateway24h: { served: g.served, failovers: g.failovers, allFailed: g.allFailed, noCandidates: g.noCandidates } };
    },
    get_fallback_chain({ universal: slot = 1 }, d) {
      return { universal: slot, entries: vault.getChain(d, slot).map((c, i) => ({ position: i + 1, keyId: c.keyId, name: c.name, provider: c.provider, model: c.model || '', state: c.state })) };
    },
    usage_summary({ period = 'today' }, d) {
      const u = usageSummary(period, { now: now() });
      const names = new Map(d.keys.map(k => [k.id, k.name]));
      const rows = (map, label) => Object.entries(map).map(([id, b]) => ({ ...label(id), ...usage(b) })).sort((a, b) => b.requests - a.requests || b.cost - a.cost);
      return { period, total: usage(u.total), byProvider: rows(u.byProvider, provider => ({ provider })), byModel: rows(u.byModel, model => ({ model })),
        byKey: rows(u.byKey, id => ({ name: names.get(id) ?? 'Deleted key' })),
        note: 'Costs are estimates in US dollars from approximate list prices. Models without a known price add $0.' };
    },
    key_reminders({ withinDays }, d) {
      return { reminders: dueKeys(d.keys, { now: now(), leadDays: withinDays ?? d.settings.reminderLeadDays ?? 7 })
        .map(r => ({ name: r.name, provider: r.provider, kind: r.kind, dueAt: r.dueAt, daysLeft: r.daysLeft, overdue: r.overdue })) };
    },
    async gateway_doctor() {
      const { gateway, chain: c, spend, next } = await gatewayDoctor(vault, { fetchImpl });
      return { gateway, chain: { total: c.total, valid: c.valid, unchecked: c.unchecked, limited: c.limited, unusable: c.unusable }, spend, next };
    },
    list_free_providers({ category, query }) {
      const q = (query || '').toLowerCase();
      return { providers: loadProviders().providers.filter(p => p.free && (!category || p.category === category) && (!q || `${p.name} ${p.freeTier}`.toLowerCase().includes(q)))
        .map(p => ({ id: p.id, name: p.name, category: p.category || '', freeTier: p.freeTier || '', signupUrl: p.signupUrl || '', chainReady: !!p.openaiBaseUrl, unverified: p.source === 'freellmapi' })) };
    },
    async check_all_keys(_args, d) {
      if (now() - lastCheck < CHECK_EVERY_MS) throw stop('too_many');
      lastCheck = now();
      const done = []; let timer;
      const checking = Promise.resolve(checkAll(vault, { onResult: r => done.push({ name: r.name, provider: r.provider, state: r.state }) })).then(() => true).finally(onChange);
      const late = new Promise(r => { timer = setTimeout(() => r(false), CHECK_ANSWER_MS); });
      try {
        const finished = await Promise.race([checking, late]);
        return { finished, checked: done.length, total: d.keys.filter(k => !isRetired(k)).length, results: [...done] };
      } finally { clearTimeout(timer); }
    },
    set_fallback_chain({ entries, universal: slot = 1 }, d, connection) {
      const keys = entries.map(({ key }) => {
        const named = d.keys.filter(k => k.name === key);
        const k = d.keys.find(x => x.id === key) || (named.length === 1 ? named[0] : null);
        if (!k || isRetired(k) || !Vault.chainable(k)) throw stop('bad_args');
        return k;
      });
      if (new Set(keys.map(k => k.id)).size !== keys.length) throw stop('bad_args');
      const next = keys.map((k, i) => ({ keyId: k.id, model: entries[i].model || '' }));
      const current = chainHolder(d, slot).chain.map(c => ({ keyId: c.keyId, model: c.model || '' }));
      const lines = changeLines(d, slot, next, current, connection.redirectHost);
      if (!lines) throw stop('bad_args');
      // keyName stays empty: after a denial, the pause covers this connection whatever it asks for next.
      const info = { action: 'set_chain', requester: plain(connection.name, 60), keyName: '', lines };   // the address is in the lines, whole
      const requestId = `r_${crypto.randomBytes(16).toString('base64url')}`;
      asks = asks.filter(at => now() - at < ASK_WINDOW_MS);
      const refused = limiter.check(info, { remote: true }) || (asks.length >= ASK_MAX ? `too many approval requests (max ${ASK_MAX} per 10 minutes)` : null);
      results.set(requestId, { connectionId: connection.id, state: refused ? 'refused' : 'waiting_for_approval', reason: refused || '', at: now() });
      tidy();
      if (refused) return { state: 'refused', requestId, reason: refused };
      const approvalSlot = limiter.start({ remote: true }); asks.push(now());
      decide(requestId, info, { profile: profileId(), connectionId: connection.id, slot, current, next, keys: keys.map(k => ({ id: k.id, name: k.name, updatedAt: k.updatedAt })) }, approvalSlot);
      return { state: 'waiting_for_approval', requestId };
    },
    get_change_result({ requestId }, _d, connection) {
      tidy();
      const r = results.get(requestId);
      if (!r || r.connectionId !== connection.id) return { state: 'unknown' };
      return { state: r.state, ...(r.reason ? { reason: r.reason } : {}) };
    }
  };

  return {
    /** Never throws: the caller gets an answer or one of the fixed error sentences. */
    async run({ connection, tool, args = {}, locked = false, viewWhileLocked = false }) {
      const fail = (code) => ({ ok: false, code, message: ERRORS[code] });
      try {
        const t = BY_NAME.get(tool);
        if (!t || t.answeredBy !== 'app') return fail('unknown_tool');
        const manages = t.scope === 'ik:manage';
        if (manages && connection.access !== 'manage') return fail('view_only');
        if (locked && (manages || !viewWhileLocked)) return fail('locked');
        const input = t.schema.safeParse(args);
        if (!input.success) return fail('bad_args');
        const d = vault.read();
        const answer = await handlers[tool](input.data, d, connection);
        const data = hide(answer, secretsIn(d));
        return Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_ANSWER_BYTES ? fail('too_large') : { ok: true, data };
      } catch (e) {
        if (e?.message === PASSPHRASE_REQUIRED) return fail('locked');
        return fail(Object.hasOwn(ERRORS, e?.code ?? '') ? e.code : 'failed');
      }
    }
  };
}
