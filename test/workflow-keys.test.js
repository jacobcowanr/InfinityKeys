import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.INFINITYKEYS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-workflow-keys-'));
process.env.INFINITYKEYS_KEYSTORE = 'file';
const { Vault } = await import('../src/core/vault.js');
const { createWorkflowKeys } = await import('../src/main/workflow-keys.js');

function setup(over = {}) {
  const home = process.env.INFINITYKEYS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-workflow-keys-'));   // read on every call
  const vault = new Vault().init();
  const s = { vault, home, gateway: { running: true, port: 18790 }, profile: 'a', copied: [], audits: [], request: null, unlock: async () => {}, checks: [] };
  s.keys = createWorkflowKeys({ vault: () => s.vault, gateway: () => s.gateway, profile: () => s.profile, requireUnlock: r => s.unlock(r),
    copySecret: async t => { s.copied.push(t); await s.onCopy?.(); }, copyText: async t => { s.copied.push(t); }, audit: e => s.audits.push(e),
    lastRequests: ids => (s.request ? Object.fromEntries(ids.map(id => [id, s.request])) : {}), check: async o => { s.checks.push(o); await s.onCheck?.(); return { status: 'ready' }; }, ...over });
  s.active = () => s.vault.listScopedKeys().filter(k => !k.revokedAt);
  s.state = id => s.keys.status(id).state;
  return s;
}

test('connecting makes one labelled key, tests it and never returns or records it', async () => {
  const s = setup(), r = await s.keys.connect({ id: 'n8n' });
  const key = s.checks[0].key;
  assert.ok(s.vault.matchScopedToken(key), 'the test used the dedicated key');
  assert.notEqual(key, s.vault.getSettings().universalKey);
  assert.equal(r.test.status, 'ready');
  assert.deepEqual(s.active().map(k => k.label), ['Workflow: n8n']);
  for (const [where, value] of Object.entries({ reply: r, list: s.keys.list(), status: s.keys.status('n8n'), audits: s.audits, settings: s.vault.getSettings() }))
    assert.ok(!JSON.stringify(value).includes(key), `${where} holds the key`);
  assert.equal(s.state('n8n'), 'ready_to_copy');
});

test('the key can be copied once, only after unlocking, and then only waits for a request', async () => {
  const s = setup(); await s.keys.connect({ id: 'n8n' });
  s.unlock = async () => { throw new Error('no'); };
  await assert.rejects(s.keys.copy({ id: 'n8n', part: 'secret' }), /no/);
  assert.equal(s.copied.length, 0);
  s.unlock = async () => {};
  await s.keys.copy({ id: 'n8n', part: 'secret' });
  assert.equal(s.copied[0], s.checks[0].key, 'n8n gets the key alone');
  await assert.rejects(s.keys.copy({ id: 'n8n', part: 'secret' }), /no longer held/);
  assert.equal(s.state('n8n'), 'waiting');
  assert.deepEqual(await s.keys.test({ id: 'n8n' }), { status: 'key_forgotten' });
  s.keys.dropAll();
  assert.equal(s.active().length, 1, 'a copied key keeps working after a lock');
  s.request = { at: '2026-12-26T00:00:00.000Z', ok: true, status: 200, keyName: 'provider key' };
  assert.deepEqual(s.keys.status('n8n').lastRequest, { at: '2026-12-26T00:00:00.000Z', ok: true, status: 200, reason: null });
  assert.equal(s.state('n8n'), 'used');
  s.request = { at: '2026-12-26T00:00:00.000Z', ok: false, status: 502 };
  assert.equal(s.state('n8n'), 'failing');
  assert.ok(!JSON.stringify(s.audits).includes(s.checks[0].key));
});

test('a key nobody copied is revoked on lock, after the wait, and after a crash', async () => {
  const s = setup(); await s.keys.connect({ id: 'crewai' });
  s.keys.dropAll();
  assert.equal(s.active().length, 0); assert.equal(s.state('crewai'), 'none');
  let told = 0;
  const t = setup({ holdMs: 5, changed: () => { told++; } }); await t.keys.connect({ id: 'langgraph' });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(t.active().length, 0); assert.equal(told, 1);
  const c = setup(); await c.keys.connect({ id: 'n8n' });
  const reopened = createWorkflowKeys({ vault: () => c.vault, gateway: () => c.gateway, profile: () => 'a', audit() {}, lastRequests: () => ({}) });
  assert.equal(reopened.list().tools[0].state, 'none'); assert.equal(c.active().length, 0);
});

test('locking, a new gateway or another profile in the middle of anything gives nothing away', async () => {
  const s = setup(); s.onCheck = () => s.keys.dropAll();
  await assert.rejects(s.keys.connect({ id: 'n8n' }), /lock changed/); assert.equal(s.active().length, 0);
  const u = setup(); await u.keys.connect({ id: 'n8n' });
  u.unlock = async () => { u.keys.dropAll(); };
  await assert.rejects(u.keys.copy({ id: 'n8n', part: 'secret' }), /no longer held/); assert.equal(u.copied.length, 0);
  const c = setup(); await c.keys.connect({ id: 'n8n' }); c.onCopy = () => c.keys.dropAll();
  await assert.rejects(c.keys.copy({ id: 'n8n', part: 'secret' }), /no longer held/); assert.equal(c.active().length, 0, 'what was copied no longer works');
  const g = setup(); await g.keys.connect({ id: 'n8n' }); g.gateway = { running: true, port: 18790 };
  await assert.rejects(g.keys.copy({ id: 'n8n', part: 'secret' }), /no longer held/); assert.equal(g.active().length, 0);
  const p = setup(); await p.keys.connect({ id: 'n8n' });
  const first = p.vault; p.vault = setup().vault; p.profile = 'b'; p.gateway = { running: true, port: 18790 };   // a switch always starts a new gateway
  assert.equal(p.state('n8n'), 'none'); assert.equal(p.vault.listScopedKeys().length, 0, 'the other profile is untouched');
  p.vault = first; p.profile = 'a'; process.env.INFINITYKEYS_HOME = p.home; p.keys.list();
  assert.equal(p.active().length, 0, 'revoked when its own profile opens again');
});

test('replacing and revoking stop the old key, and leave every other key alone', async () => {
  const s = setup(); const other = s.vault.createScopedKey({ label: 'Mine' }).key;
  await s.keys.connect({ id: 'langgraph' }); await s.keys.copy({ id: 'langgraph', part: 'secret' });
  const old = s.checks[0].key;
  assert.ok(s.copied[0].includes(`INFINITYKEYS_LANGGRAPH_KEY=${old}`));
  await assert.rejects(s.keys.connect({ id: 'langgraph' }), /already has a key/);
  await s.keys.connect({ id: 'langgraph', replace: true });
  assert.ok(s.vault.matchScopedToken(old).revokedAt); assert.notEqual(s.checks[1].key, old);
  s.keys.revoke({ id: 'langgraph' });
  assert.deepEqual(s.active().map(k => k.label), ['Mine']); assert.ok(!s.vault.matchScopedToken(other).revokedAt);
});

test('unknown tools and parts are refused, the address needs no unlock, and nothing starts without the gateway', async () => {
  const s = setup(); s.unlock = async () => { throw new Error('locked'); };
  for (const id of ['', 'zapier', '__proto__', undefined]) { await assert.rejects(s.keys.connect({ id }), /Unknown workflow tool/); assert.throws(() => s.keys.revoke({ id }), /Unknown/); assert.throws(() => s.keys.status(id), /Unknown/); }
  await assert.rejects(s.keys.copy({ id: 'n8n', part: 'key' }), /Unknown part/);
  await s.keys.copy({ id: 'n8n', part: 'address' }); assert.deepEqual(s.copied, ['http://127.0.0.1:18790/v1']);
  s.gateway = { running: false };
  await assert.rejects(s.keys.connect({ id: 'n8n' }), /Start the gateway/); assert.equal(s.active().length, 0);
});

test('one preset can be connected twice, with its own name, limits and key each', async () => {
  const s = setup(), a = await s.keys.connect({ tool: 'crewai' }), b = await s.keys.connect({ tool: 'crewai', limits: { providers: ['groq'], budgetUsd: 2 } }), c = await s.keys.connect({ tool: 'crewai', name: 'Research crew' });
  assert.equal(a.id, 'crewai'); assert.match(b.id, /^crewai~[0-9a-f]{6}$/); assert.notEqual(b.id, c.id);
  assert.deepEqual(s.active().map(k => [k.label, k.client]), [['Workflow: CrewAI', 'crewai'], ['Workflow: CrewAI 2', 'crewai'], ['Research crew', 'crewai']]);
  assert.deepEqual(s.keys.list().connections.map(x => [x.id, x.tool, x.name]), [[a.id, 'crewai', 'CrewAI'], [b.id, 'crewai', 'CrewAI 2'], [c.id, 'crewai', 'Research crew']]);
  assert.equal(s.keys.list().tools.find(t => t.id === 'crewai').name, 'CrewAI', 'a connection\'s name never renames the tool');
  assert.equal(s.checks[1].limits.providers[0], 'groq', 'the check looks at that key\'s limits');
  await s.keys.copy({ id: b.id, part: 'secret' }); assert.ok(s.copied[0].includes(s.checks[1].key));
  s.keys.revoke({ id: a.id }); assert.deepEqual(s.active().map(k => k.label), ['Workflow: CrewAI 2', 'Research crew']);
  assert.ok(!JSON.stringify(s.keys.list()).includes(s.checks[1].key));
});

test('replacing keeps the name and limits; a refused change leaves the old key working', async () => {
  const s = setup(), { id } = await s.keys.connect({ tool: 'n8n', name: 'Mailer', limits: { models: ['gpt-*'], tier: 'cheap', budgetUsd: 3, budgetPeriod: 'daily' } });
  await s.keys.copy({ id, part: 'secret' });
  await s.keys.connect({ id, replace: true });
  const [k] = s.active(); assert.equal(s.active().length, 1);
  assert.deepEqual([k.label, k.models, k.tier, k.budgetUsd, k.budgetPeriod], ['Mailer', ['gpt-*'], 'cheap', 3, 'daily']);
  await s.keys.copy({ id, part: 'secret' });
  await assert.rejects(s.keys.connect({ id, replace: true, limits: { tier: 'gold' } }), /tier/);
  s.vault.updateScopedKey(k.id, { expiresAt: new Date(Date.now() - 1000).toISOString() });
  assert.equal(s.state(id), 'expired');
  await assert.rejects(s.keys.connect({ id, replace: true }), /expiry date has passed/);
  assert.equal(s.active().length, 1, 'still the old key, never one without its limit');
  s.vault.createScopedKey({ label: 'Taken' });
  await assert.rejects(s.keys.connect({ tool: 'crewai', name: 'taken' }), /already has this name/);
});

test('a key revoked somewhere else can no longer be copied', async () => {
  const s = setup(); await s.keys.connect({ id: 'n8n' }); s.vault.revokeScopedKey(s.active()[0].id);
  await assert.rejects(s.keys.copy({ id: 'n8n', part: 'secret' }), /no longer held/); assert.equal(s.copied.length, 0);
});
