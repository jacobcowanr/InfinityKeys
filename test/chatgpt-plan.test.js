// Staying connected to ChatGPT: one refresh at a time, nothing lost, nothing written to the wrong profile.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import { fakeOpenAI } from './fixtures/fake-openai.js';
import { appendAudit } from '../src/core/audit.js';
import { Vault } from '../src/core/vault.js';
import { createChatgptPlan } from '../src/main/chatgpt-plan.js';

const TOKEN = '/api/accounts/oauth/token', REVOKE = '/api/accounts/oauth/revoke', MODELS = '/v1/models', HOUR = 3600_000;
const code = c => e => { assert.equal(e.code, c, e.message); return true; };
let vault, ai, plan, clock, audits, unlocks, waits, browse;
const saved = (i = 0) => vault.read().chatgptPlan.accounts[i];
beforeEach(() => {
  tempHome(); vault = new Vault().init(); ai = fakeOpenAI(); clock = Date.now(); audits = []; unlocks = []; waits = [];
  browse = async url => { const q = new URL(url).searchParams; ai.nonce = q.get('nonce'); await fetch(`${q.get('redirect_uri')}?${new URLSearchParams({ code: 'c', state: q.get('state'), client_id: ai.clientId })}`); };
  plan = createChatgptPlan({ vault, openBrowser: url => browse(url), requireUnlock: async why => { unlocks.push(why); }, audit: e => audits.push(appendAudit(e)), fetchImpl: ai.fetch, now: () => clock, sleep: async ms => { waits.push(ms); } });
});
const connected = async () => { const list = await plan.connect(); ai.forget(); return list.find(a => a.active).id; };
const gate = () => { let open; const shut = new Promise(r => { open = r; }); return { shut, open }; };

test('connecting asks to unlock first, then saves the account', async () => {
  const list = await plan.connect();
  assert.deepEqual(unlocks, ['use your ChatGPT plan']); assert.equal(list.length, 1); assert.equal(list[0].state, 'connected'); assert.deepEqual(plan.state(), { accounts: list, connecting: false });
  assert.deepEqual(audits.map(a => a.event), ['chatgpt_connected']); assert.doesNotMatch(JSON.stringify([audits, list]), /fake-|oaiapp_|user-1/); assert.doesNotMatch(JSON.stringify(audits), /example\.com/);
});

test('a refused unlock opens no browser', async () => {
  let opened = 0; browse = async () => { opened++; };
  const shut = createChatgptPlan({ vault, openBrowser: url => browse(url), requireUnlock: async () => { throw new Error('locked'); }, audit() {}, fetchImpl: ai.fetch });
  await assert.rejects(shut.connect(), /locked/); assert.equal(opened, 0); assert.equal(shut.state().connecting, false);
});

test('a good token is used as it is', async () => {
  const id = await connected(); assert.deepEqual(await plan.token(), { accountId: id, accessToken: 'fake-access-1' }); assert.equal(ai.seen.length, 0);
});

test('two requests at once refresh only once', async () => {
  await connected(); clock += HOUR - 4 * 60_000;
  const [a, b] = await Promise.all([plan.token(), plan.token()]);
  assert.equal(a.accessToken, 'fake-access-2'); assert.equal(b.accessToken, 'fake-access-2'); assert.equal(ai.count(TOKEN), 1);
  assert.equal(saved().refreshToken, 'fake-refresh-2'); assert.equal((await plan.token({ force: true })).accessToken, 'fake-access-3');
});

test('an ended sign-in is cleared; a bad connection is not', async () => {
  await connected(); ai.on[TOKEN] = () => ({ status: 503 });
  await assert.rejects(plan.token({ force: true }), code('network')); assert.equal(saved().refreshToken, 'fake-refresh-1'); assert.equal(saved().state, 'connected');
  ai.on[TOKEN] = () => ({ status: 400, json: { error: 'refresh_token_reused' } });
  await assert.rejects(plan.token({ force: true }), code('signin-again')); assert.equal(saved().refreshToken, ''); assert.equal(saved().state, 'signin');
  ai.forget(); await assert.rejects(plan.token(), code('signin-again')); assert.equal(ai.seen.length, 0);
});

test('without the plan permission nothing is sent', async () => {
  ai.scope = 'openid profile email offline_access'; const list = await plan.connect(); ai.forget();
  assert.equal(list[0].state, 'consent'); await assert.rejects(plan.token(), code('consent')); assert.equal(ai.seen.length, 0);
});

test('with no account there is nothing to use', async () => { await assert.rejects(plan.token(), code('signin-again')); });

test('the model list is OpenAI\'s, in its order, and kept for ten minutes per account', async () => {
  const first = await connected(); const want = [{ id: 'gpt-b', name: 'GPT B' }, { id: 'gpt-a', name: 'GPT A' }];
  assert.deepEqual(await plan.models(), want); assert.equal(ai.seen[0].headers.authorization, 'Bearer fake-access-1'); assert.equal(ai.seen[0].redirect, 'error');
  clock += 9 * 60_000; await plan.models(); assert.equal(ai.count(MODELS), 1);
  clock += 2 * 60_000; await plan.models(); assert.equal(ai.count(MODELS), 2);
  ai.subject = 'user-2'; await plan.connect(); ai.on[MODELS] = () => ({ json: { models: [{ slug: 'gpt-c', display_name: 'GPT C', visibility: 'list' }] } });
  assert.deepEqual(await plan.models(), [{ id: 'gpt-c', name: 'GPT C' }]); assert.equal(ai.count(MODELS), 3);
  plan.use(first); assert.deepEqual(await plan.models(), want, 'never the other account\'s list'); assert.equal(ai.count(MODELS), 3);
});

test('a rejected token is renewed once for the model list', async () => {
  await connected(); ai.on[MODELS] = (_, r) => (r.headers.authorization === 'Bearer fake-access-1' ? { status: 401 } : undefined);
  assert.equal((await plan.models()).length, 2); assert.equal(ai.count(TOKEN), 1);
  ai.on[MODELS] = () => ({ status: 401 }); clock += 11 * 60_000; ai.forget();
  await assert.rejects(plan.models(), code('chatgpt-signin')); assert.equal(ai.count(MODELS), 2);
  ai.on[MODELS] = () => ({ status: 403, json: { error: { code: 'subscription_sharing_user_not_eligible' } } }); await assert.rejects(plan.models(), code('chatgpt-not-eligible'));
  ai.on[MODELS] = () => new TypeError('fetch failed'); await assert.rejects(plan.models(), code('network'));
});

test('signing out tells OpenAI, then drops the tokens', async () => {
  const id = await connected(); assert.deepEqual(await plan.signOut(id), { revoked: true });
  assert.equal(ai.seen[0].body.token, 'fake-refresh-1'); assert.equal(saved().state, 'out'); assert.equal(saved().accessToken, '');
  assert.equal(audits.at(-1).event, 'chatgpt_signed_out'); assert.doesNotMatch(JSON.stringify(audits), /fake-|example\.com/);
});

test('signing out still works here when OpenAI cannot be reached', async () => {
  const id = await connected(); ai.on[REVOKE] = () => ({ status: 500 });
  assert.deepEqual(await plan.signOut(id), { revoked: false }); assert.equal(ai.count(REVOKE), 3); assert.deepEqual(waits, [500, 1000]); assert.equal(saved().refreshToken, '');
});

test('signing out during a refresh ends the new sign-in, not the used one', async () => {
  const id = await connected(), g = gate(); ai.on[TOKEN] = async () => { await g.shut; };
  const t = plan.token({ force: true }).catch(e => e), out = plan.signOut(id); g.open(); await t;
  assert.deepEqual(await out, { revoked: true }); assert.equal(ai.seen.find(s => s.path === REVOKE).body.token, 'fake-refresh-2'); assert.equal(saved().state, 'out');
});

test('signOutAll ends every account that still has a sign-in', async () => {
  const first = await connected(); ai.subject = 'user-2'; await connected(); ai.subject = 'user-3'; await connected(); await plan.signOut(first); ai.forget();
  assert.deepEqual(await plan.signOutAll(), { revoked: true }); assert.equal(ai.count(REVOKE), 2);
  ai.subject = 'user-4'; await connected(); ai.on[REVOKE] = () => ({ status: 500 }); assert.deepEqual(await plan.signOutAll(), { revoked: false });
});

test('locking during a refresh does not lose the sign-in', async () => {
  await connected(); const g = gate(); ai.on[TOKEN] = async () => { await g.shut; };
  const t = plan.token({ force: true }).catch(e => e), stopped = plan.stopAll(); g.open(); await stopped; await t;
  assert.equal(saved().refreshToken, 'fake-refresh-2', 'the old one can never be used again');
});

test('a refresh that ends after a profile switch writes nothing there', async () => {
  await connected(); const g = gate(); ai.on[TOKEN] = async () => { await g.shut; };
  const t = plan.token({ force: true }); tempHome(); vault.init(); const before = vault.read(); g.open();
  await assert.rejects(t, code('cancelled')); assert.deepEqual(vault.read(), before);
});

test('stopping cancels a sign-in and forgets the model list', async () => {
  await connected(); await plan.models(); browse = () => {}; const c = plan.connect(); const failed = assert.rejects(c, code('cancelled'));
  await new Promise(r => setTimeout(r, 20)); assert.equal(plan.state().connecting, true);
  await plan.stopAll(); await failed; assert.equal(plan.state().connecting, false); assert.equal(plan.state().accounts.length, 1);
  await plan.models(); assert.equal(ai.count(MODELS), 2);
});

test('locking while the unlock question is open starts no sign-in', async () => {
  const g = gate(); let opened = 0;
  const p = createChatgptPlan({ vault, openBrowser: () => { opened++; }, requireUnlock: () => g.shut, audit() {}, fetchImpl: ai.fetch });
  const c = p.connect(); await p.stopAll(); g.open(); await assert.rejects(c, code('cancelled')); assert.equal(opened, 0);
});

test('starting again replaces a sign-in left open', async () => {
  const real = browse; browse = () => {}; const old = assert.rejects(plan.connect(), code('cancelled')); await new Promise(r => setTimeout(r, 20));
  browse = real; assert.equal((await plan.connect()).length, 1); await old; assert.equal(plan.state().connecting, false);
});

test('renewing as somebody else leaves the saved account alone and drops the new sign-in', async () => {
  const id = await connected(), before = saved(); ai.subject = 'user-2';
  await assert.rejects(plan.connect(id), code('identity')); assert.deepEqual(saved(), before); assert.equal(vault.read().chatgptPlan.accounts.length, 1);
  assert.equal(ai.seen.find(s => s.path === REVOKE).body.token, 'fake-refresh-2');
});

test('the welcome is remembered', async () => { const id = await connected(); plan.welcomed(id); assert.equal(plan.state().accounts[0].welcomed, true); });

test('cancel ends a sign-in that is waiting, and leaves everything else alone', async () => {
  const id = await connected(); browse = async () => {};
  const waiting = assert.rejects(plan.connect(), code('cancelled')); await new Promise(r => setTimeout(r, 30)); assert.equal(plan.state().connecting, true);
  try { plan.cancel(); assert.equal(plan.state().connecting, false); } finally { await plan.stopAll(); await waiting; }
  assert.equal(plan.state().accounts[0].id, id);
});

test('a signed-out account can be taken off the list', async () => {
  const id = await connected(); assert.throws(() => plan.remove(id), /Sign out first/); await plan.signOut(id); plan.remove(id); assert.deepEqual(plan.state().accounts, []);
});

test('the page in the browser speaks the app\'s language', async () => {
  let page; browse = async url => { const q = new URL(url).searchParams; ai.nonce = q.get('nonce'); page = fetch(`${q.get('redirect_uri')}?${new URLSearchParams({ code: 'c', state: q.get('state'), client_id: ai.clientId })}`).then(r => r.text()); };
  await plan.connect(null, { say: t => `[${t}]` }); assert.match(await page, /\[You can close this tab and go back to InfinityKeys\.\]/);
});
