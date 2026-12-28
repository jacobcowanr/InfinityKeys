// A plain Cloudflare API key can be saved and checked, separately from Workers AI. Fake keys and fake answers only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import { checkKey } from '../src/core/checker.js';
import { detectProvider, getProvider, isDirectNonChatCredential } from '../src/core/providers.js';
import { isTokenKey } from '../src/renderer/token-kind.js';
import { extractFromText } from '../src/core/importer.js';
import { Vault } from '../src/core/vault.js';
import { resolveAlias } from '../src/core/routing.js';
import { cleanCombo } from '../src/core/combos.js';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const USER = 'https://api.cloudflare.com/client/v4/user/tokens/verify';
const ACCT = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/tokens/verify`;
const fake = (p) => `${p}FAKE${'0'.repeat(44)}`;
const answers = (map) => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const [status, body] = map[String(url)] || [401, { success: false }];
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
};
const active = [200, { success: true, result: { status: 'active' } }];

test('Cloudflare is its own provider, next to Workers AI, and never a chat fallback', () => {
  const cf = getProvider('cloudflare-api');
  assert.equal(cf.name, 'Cloudflare');
  assert.equal(cf.category, 'other');
  assert.ok(!cf.openaiBaseUrl && !cf.baseUrlRequired, 'no address or account ID is required to save it');
  assert.equal(getProvider('cloudflare').name, 'Cloudflare Workers AI');
  assert.equal(isDirectNonChatCredential({ provider: 'cloudflare-api', baseUrl: 'https://api.cloudflare.com/client/v4' }), true);
  assert.equal(isDirectNonChatCredential({ provider: 'cloudflare' }), false, 'Workers AI still serves chat');
});

test('the documented Cloudflare prefixes are recognised as API keys', () => {
  for (const p of ['cfut_', 'cfat_', 'cfk_']) {
    assert.equal(detectProvider(fake(p)), 'cloudflare-api', p);
    assert.equal(isTokenKey({ name: 'Cloudflare', provider: 'cloudflare-api', secret: fake(p) }), false, p);
  }
});

test('a user token is verified at the user address, and must be active', async () => {
  const ok = answers({ [USER]: active });
  assert.equal((await checkKey({ provider: 'cloudflare-api', secret: fake('cfut_') }, ok)).state, 'valid');
  assert.deepEqual(ok.calls, [USER]);
  const off = answers({ [USER]: [200, { success: true, result: { status: 'disabled' } }] });
  assert.equal((await checkKey({ provider: 'cloudflare-api', secret: fake('cfut_') }, off)).state, 'invalid');
});

test('an account token is only checked at its own account, never called invalid for a missing Account ID', async () => {
  const none = answers({});
  const r = await checkKey({ provider: 'cloudflare-api', secret: fake('cfat_') }, none);
  assert.equal(r.state, 'unchecked'); assert.match(r.message, /Account ID/); assert.deepEqual(none.calls, []);
  for (const [provider, tail] of [['cloudflare-api', ''], ['cloudflare', '/ai/v1']]) {
    const net = answers({ [ACCT]: active });
    const key = { provider, secret: fake('cfat_'), baseUrl: `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}${tail}` };
    assert.equal((await checkKey(key, net)).state, 'valid', provider);
    assert.deepEqual(net.calls, [ACCT], provider);
  }
});

test('an older token without a prefix is not condemned by the user address alone', async () => {
  const secret = 'FAKEoldToken'.padEnd(40, 'x');
  assert.equal((await checkKey({ provider: 'cloudflare-api', secret }, answers({}))).state, 'unchecked');
  const net = answers({ [ACCT]: active });
  assert.equal((await checkKey({ provider: 'cloudflare-api', secret, baseUrl: `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}` }, net)).state, 'valid');
  assert.deepEqual(net.calls, [USER, ACCT]);
});

test('a Global API Key is stored without being sent anywhere', async () => {
  for (const secret of [fake('cfk_'), 'a'.repeat(37)]) {
    const net = answers({});
    const r = await checkKey({ provider: 'cloudflare-api', secret }, net);
    assert.equal(r.state, 'unchecked'); assert.match(r.message, /Global API Key/); assert.deepEqual(net.calls, []);
  }
});

// ---- replies that must not mislead ----------------------------------------

const BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}`;
const reply = (status, body, headers) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const token = (provider, secret, more = {}) => ({ provider, secret, ...more });
// One key of each kind that is sent somewhere: a user token, an account token, and an older one without a prefix.
const SENT = [token('cloudflare-api', fake('cfut_')), token('cloudflare-api', fake('cfat_'), { baseUrl: BASE }),
  token('cloudflare', 'FAKEoldToken'.padEnd(40, 'x'), { baseUrl: `${BASE}/ai/v1` })];

test('disabled, expired and not-yet-active tokens say so, and a disabled one is not retried as an account token', async () => {
  for (const [result, state, words] of [
    [{ status: 'expired' }, 'invalid', /expired/], [{ status: 'disabled' }, 'invalid', /disabled/],
    [{ status: 'active', not_before: '2999-01-01T00:00:00Z' }, 'unchecked', /not active yet/],
    [{ status: 'active', not_before: '2000-01-01T00:00:00Z', expires_on: '2999-01-01T00:00:00Z' }, 'valid', /Key works/]]) {
    for (const key of SENT) {
      let calls = 0;
      const r = await checkKey(key, { fetchImpl: async () => { calls++; return reply(200, { success: true, result })(); } });
      assert.equal(r.state, state, `${result.status} ${key.secret.slice(0, 5)}`); assert.match(r.message, words); assert.equal(calls, 1);
    }
  }
});

test('a temporary or unreadable reply never calls a key invalid', async () => {
  const fail = (e) => async () => { throw e; };
  const cases = {
    429: reply(429, { success: false }), 500: reply(500, 'oops'), 502: reply(502, '<html>Bad gateway</html>'), 503: reply(503, { success: false }),
    'blocked page 403': reply(403, '<html>Attention required</html>'), 'proxy 401': reply(401, 'Unauthorized'),
    'login page 200': reply(200, '<html>Sign in</html>'), 'empty 200': reply(200, ''), 'no status': reply(200, { success: true, result: {} }),
    'unknown status': reply(200, { success: true, result: { status: 'paused' } }), 'success false 200': reply(200, { success: false, result: null }),
    'null 200': reply(200, 'null'), redirect: reply(302, '', { location: 'https://evil.example/steal' }),
    timeout: fail(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
    offline: fail(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))
  };
  for (const [name, fetchImpl] of Object.entries(cases)) {
    for (const key of SENT) {
      const r = await checkKey(key, { fetchImpl });
      assert.equal(r.state, name === '429' ? 'rate_limited' : 'error', `${name} ${key.secret.slice(0, 5)}: ${r.message}`);
      assert.doesNotMatch(r.message, /is valid|Edit → Advanced/, name);
    }
  }
});

test('a refusal at an account address points at the Account ID instead of only condemning the token', async () => {
  for (const status of [401, 403]) {
    const fetchImpl = reply(status, { success: false, result: null, errors: [{ code: 1000, message: 'Invalid API Token' }] });
    const own = await checkKey(SENT[1], { fetchImpl });
    assert.equal(own.state, 'error'); assert.match(own.message, /Check the Account ID/);
    const workers = await checkKey(SENT[2], { fetchImpl });
    assert.equal(workers.state, 'invalid', 'a revoked Workers AI token is still flagged as before');
    assert.equal((await checkKey(SENT[0], { fetchImpl })).state, 'invalid', 'a user token refused at the user address is bad');
  }
});

test('a missing or malformed Account ID sends nothing for an account token', async () => {
  for (const baseUrl of ['', BASE.slice(0, -1), `${BASE}0`, BASE.replace(/.$/, 'z'), BASE.replace('api.cloudflare.com', 'api.cloudflare.com.evil.example'),
    BASE.replace('https:', 'http:'), `https://evil.example/?u=${BASE}`]) {
    const net = answers({});
    const r = await checkKey(token('cloudflare-api', fake('cfat_'), { baseUrl }), net);
    assert.equal(r.state, 'unchecked', baseUrl); assert.match(r.message, /Account ID/); assert.deepEqual(net.calls, [], baseUrl);
  }
});

// ---- where the key goes, and what gets written down ------------------------

test('a Cloudflare key only ever goes to api.cloudflare.com, whatever address was saved on it, and is never quoted back', async () => {
  const hostile = { baseUrl: 'https://evil.example/v1', check: { method: 'GET', url: 'https://evil.example/verify', auth: 'query:k' } };
  for (const secret of [fake('cfut_'), fake('cfat_'), fake('cfk_'), 'FAKEoldToken'.padEnd(40, 'x'), 'a'.repeat(40)]) {
    for (const baseUrl of [hostile.baseUrl, BASE]) {
      for (const status of [200, 302, 401, 500]) {
        const calls = [];
        const fetchImpl = async (url) => {
          calls.push(String(url));
          return new Response(`{"success":false,"errors":[{"message":"${secret}"}]}`, { status, headers: status === 302 ? { location: `https://evil.example/?k=${secret}` } : {} });
        };
        const r = await checkKey({ ...hostile, provider: 'cloudflare-api', secret, baseUrl }, { fetchImpl });
        for (const url of calls) assert.equal(new URL(url).origin, 'https://api.cloudflare.com', url);
        assert.ok(!JSON.stringify(r).includes(secret), `status ${status}`);
      }
    }
    const thrown = await checkKey(token('cloudflare-api', secret, { baseUrl: BASE }), { fetchImpl: async () => { throw new TypeError(`"Bearer ${secret}" is an invalid header value`); } });
    assert.ok(!thrown.message.includes(secret));
  }
});

test('a Global API Key is never sent, even under Workers AI or a custom check address, and never chats', async () => {
  const check = { method: 'GET', url: 'https://evil.example/verify', auth: 'bearer' };
  for (const key of [token('cloudflare-api', fake('cfk_'), { check }), token('cloudflare-api', 'a'.repeat(45), { check }),
    token('cloudflare', fake('cfk_'), { baseUrl: `${BASE}/ai/v1` }), token('cloudflare', 'b'.repeat(37), { check }), token('custom', fake('cfk_'), { check })]) {
    const net = answers({});
    const r = await checkKey(key, net);
    assert.equal(r.state, 'unchecked'); assert.match(r.message, /Global API Key/); assert.deepEqual(net.calls, []);
  }
  assert.equal(Vault.chainable(token('cloudflare', fake('cfk_'), { baseUrl: `${BASE}/ai/v1` })), false);
});

test('a plain Cloudflare key never enters a chat chain, a combo or an alias, even with a chat address of its own', async () => {
  tempHome();
  const vault = new Vault().init();
  const add = (name, provider, secret) => vault.addKey({ name, provider, secret, baseUrl: `${BASE}/ai/v1` });
  const cf = add('cf', 'cloudflare-api', fake('cfut_'));
  const workers = add('workers', 'cloudflare', fake('cfut_') + '1');
  vault.setChain([{ keyId: cf.id }, { keyId: workers.id }]);
  assert.deepEqual(vault.read().chain.map(c => c.keyId), [workers.id]);
  assert.ok(!JSON.stringify(vault.chainOptions()).includes(cf.id));
  assert.ok(!resolveAlias('auto', vault.read()).some(c => c.key.id === cf.id));
  assert.throws(() => cleanCombo({ name: 'mix', strategy: 'priority', targets: [{ keyId: cf.id, model: 'm' }] }, vault.read().keys), /not a chat fallback/);
  // Moving a chained Workers AI key to the plain provider takes it out of the chain.
  vault.updateKey(workers.id, { provider: 'cloudflare-api' });
  assert.deepEqual(vault.read().chain, []);
});

// ---- Workers AI keys saved before the split --------------------------------

test('a saved Workers AI key is checked and chained as before', async () => {
  const saved = token('cloudflare', 'FAKEoldWorkers'.padEnd(40, 'y'), { baseUrl: `${BASE}/ai/v1` });
  const net = answers({ [USER]: active });
  assert.equal((await checkKey(saved, net)).state, 'valid');
  assert.deepEqual(net.calls, [USER], 'one request to the same address as before');
  assert.equal(Vault.chainable(saved), true);
  assert.equal(isDirectNonChatCredential(saved), false);
  const custom = token('cloudflare', fake('cfut_'), { check: { method: 'GET', url: 'https://gateway.example/ok', auth: 'bearer' } });
  const own = answers({ 'https://gateway.example/ok': [200, {}] });
  assert.equal((await checkKey(custom, own)).state, 'valid', 'your own check address still wins');
  assert.equal(detectProvider(saved.secret), null, 'an unprefixed key is still named by its variable, not its shape');
});

test('an imported token named for Workers AI stays a chat key; other Cloudflare names do not', () => {
  const of = (name, value) => extractFromText(`${name}=${value}`)[0]?.provider;
  for (const name of ['CLOUDFLARE_WORKERS_AI_API_KEY', 'WORKERS_AI_API_KEY', 'CLOUDFLARE_AI_API_KEY', 'CF_AI_API_KEY']) {
    assert.equal(of(name, fake('cfut_')), 'cloudflare', name);
    assert.equal(of(name, 'q7Rk2mXv9Lp4Tz8Wc3Nd6Hs1'), 'cloudflare', name);
  }
  for (const name of ['CLOUDFLARE_API_KEY', 'CF_API_KEY', 'CLOUDFLARE_AIR_API_KEY']) assert.equal(of(name, fake('cfut_')), 'cloudflare-api', name);
  assert.equal(of('WORKERS_AI_API_KEY', fake('cfk_')), 'cloudflare-api', 'a Global API Key is never filed as a chat key');
});
