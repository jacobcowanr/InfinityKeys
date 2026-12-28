// OpenAI's sign-in protocol for ChatGPT plan use, against a fake OpenAI. No network, no real account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fakeOpenAI, SCOPES } from './fixtures/fake-openai.js';
import { authorizeUrl, exchangeCode, newAttempt, readCallback, refreshTokens, revoke, verifyIdToken } from '../src/core/chatgpt-oauth.js';

const R = 'http://127.0.0.1:5123/auth/callback', H = 'urn:uuid:00000000-0000-4000-8000-000000000000';
const ACCOUNT = { clientId: 'oaiapp_1', email: 'a@example.com', idToken: 'x.y.z' }, TOKEN = '/api/accounts/oauth/token';
const code = c => e => { assert.equal(e.name, 'PlanError'); assert.equal(e.code, c); return true; };

test('first sign-in registers InfinityKeys; a later one reuses the issued client', () => {
  const a = newAttempt(), q = o => new URL(authorizeUrl({ attempt: a, redirectUri: R, hostId: H, ...o }));
  const first = q({}).searchParams, again = q({ account: ACCOUNT }).searchParams;
  assert.equal(q({}).origin + q({}).pathname, 'https://auth.openai.com/api/accounts/authorize');
  assert.equal(first.get('client_id'), 'dynamic_agent_client'); assert.equal(first.get('agent_name_hint'), 'InfinityKeys');
  assert.equal(first.get('scope'), SCOPES); assert.equal(first.get('resource'), 'https://api.openai.com/v1');
  assert.equal(first.get('response_type'), 'code'); assert.equal(first.get('redirect_uri'), R); assert.equal(first.get('ext_agent_host_id'), H);
  assert.equal(first.get('code_challenge_method'), 'S256'); assert.equal(first.get('state'), a.state); assert.equal(first.get('nonce'), a.nonce);
  assert.equal(first.get('code_challenge'), crypto.createHash('sha256').update(a.verifier).digest('base64url'));
  assert.equal(first.get('id_token_hint'), null); assert.doesNotMatch(String(q({})), new RegExp(a.verifier));
  assert.equal(again.get('client_id'), 'oaiapp_1'); assert.equal(again.get('agent_name_hint'), null);
  assert.equal(again.get('id_token_hint'), 'x.y.z'); assert.equal(again.get('login_hint'), 'a@example.com');
});

test('every attempt has its own state, nonce and verifier', () => {
  const a = newAttempt(), b = newAttempt();
  for (const k of ['state', 'nonce', 'verifier']) { assert.notEqual(a[k], b[k]); assert.ok(a[k].length >= 43); }
});

test('the callback is only read when it belongs to this attempt', () => {
  const attempt = newAttempt(), read = (params, account = null) => readCallback(`${R}?${new URLSearchParams(params)}`, { attempt, account }), s = attempt.state;
  assert.deepEqual(read({ code: 'c1', state: s, client_id: 'oaiapp_9' }), { code: 'c1', clientId: 'oaiapp_9' });
  assert.deepEqual(read({ code: 'c1', state: s, client_id: 'oaiapp_9', iss: 'https://auth.openai.com' }), { code: 'c1', clientId: 'oaiapp_9' });
  assert.deepEqual(read({ code: 'c1', state: s }, ACCOUNT), { code: 'c1', clientId: 'oaiapp_1' });
  assert.throws(() => read({ error: 'access_denied', state: 'other' }), code('state'));
  assert.throws(() => read({ code: 'c1' }), code('state'));
  assert.throws(() => read({ code: 'c1', state: s, client_id: 'oaiapp_9', iss: 'https://evil.example' }), code('state'));
  assert.throws(() => read({ error: 'access_denied', state: s }), code('denied'));
  assert.throws(() => read({ error: 'server_error', state: s }), code('signin'));
  assert.throws(() => read({ state: s, client_id: 'oaiapp_9' }), code('signin'));
  assert.throws(() => read({ code: 'c1', state: s }), code('client'));
  assert.throws(() => read({ code: 'c1', state: s, client_id: 'dynamic_agent_client' }), code('client'));
  assert.throws(() => read({ code: 'c1', state: s, client_id: 'oaiapp_2' }, ACCOUNT), code('client'));
});

test('the code is exchanged without a secret, for the same address and resource', async () => {
  const ai = fakeOpenAI();
  const t = await exchangeCode({ code: 'c1', clientId: 'oaiapp_1', verifier: 'v1', redirectUri: R, fetchImpl: ai.fetch, now: () => 1000 });
  assert.deepEqual(ai.seen[0].body, { grant_type: 'authorization_code', client_id: 'oaiapp_1', code: 'c1', code_verifier: 'v1', redirect_uri: R, resource: 'https://api.openai.com/v1' });
  assert.equal(ai.seen[0].redirect, 'error'); assert.equal(ai.seen[0].headers.authorization, undefined);
  assert.equal(t.accessToken, 'fake-access-1'); assert.equal(t.refreshToken, 'fake-refresh-1'); assert.equal(t.expiresAt, 1000 + 3600_000);
  assert.deepEqual(t.scopes, SCOPES.split(' '));
});

test('an ID token counts only with the right signature, issuer, audience, nonce and dates', async () => {
  const ai = fakeOpenAI(); ai.nonce = 'n1'; const now = Math.floor(Date.now() / 1000);
  const check = token => verifyIdToken(token, { clientId: 'oaiapp_1', nonce: 'n1', fetchImpl: ai.fetch });
  assert.deepEqual(await check(ai.idToken()), { subject: 'user-1', email: 'a@example.com' });
  assert.deepEqual(await check(ai.idToken({ exp: now - 30 })), { subject: 'user-1', email: 'a@example.com' }, 'a clock 30 seconds off is fine');
  for (const [what, token] of Object.entries({
    issuer: ai.idToken({ iss: 'https://evil.example' }), audience: ai.idToken({ aud: 'oaiapp_2' }), nonce: ai.idToken({ nonce: 'n2' }), 'no nonce': ai.idToken({ nonce: undefined }),
    expired: ai.idToken({ exp: now - 120 }), 'no expiry': ai.idToken({ exp: undefined }), 'no subject': ai.idToken({ sub: '' }), 'not yet': ai.idToken({ nbf: now + 120 }), future: ai.idToken({ iat: now + 120 }),
    signature: ai.idToken({}, { forged: true }), algorithm: ai.idToken({}, { alg: 'none' }), hs256: ai.idToken({}, { alg: 'HS256' }), 'unknown key': ai.idToken({}, { kid: 'k9' }), nonsense: 'abc', empty: '',
  })) await assert.rejects(check(token), code('identity'), what);
});

test('OpenAI changing its signing key is followed once, not looped on', async () => {
  const ai = fakeOpenAI(); ai.nonce = 'n1'; const JWKS = '/.well-known/jwks.json';
  const check = token => verifyIdToken(token, { clientId: 'oaiapp_1', nonce: 'n1', fetchImpl: ai.fetch });
  await check(ai.idToken()); await check(ai.idToken()); assert.equal(ai.count(JWKS), 1, 'the key list is kept');
  ai.kid = 'k2'; await check(ai.idToken()); assert.equal(ai.count(JWKS), 2);
  await assert.rejects(check(ai.idToken({}, { kid: 'k9' })), code('identity')); assert.equal(ai.count(JWKS), 3);
});

test('renewing sends the resource and no scope, and takes the replacement token', async () => {
  const ai = fakeOpenAI(), t = await refreshTokens({ clientId: 'oaiapp_1', refreshToken: 'old', fetchImpl: ai.fetch, now: () => 0 });
  assert.deepEqual(ai.seen[0].body, { grant_type: 'refresh_token', client_id: 'oaiapp_1', refresh_token: 'old', resource: 'https://api.openai.com/v1' });
  assert.equal(t.refreshToken, 'fake-refresh-1');
});

test('a used-up sign-in and a bad connection are told apart', async () => {
  const ai = fakeOpenAI(), go = answer => { ai.on[TOKEN] = () => answer; return refreshTokens({ clientId: 'oaiapp_1', refreshToken: 'old', fetchImpl: ai.fetch }); };
  for (const error of ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']) {
    await assert.rejects(go({ status: 400, json: { error } }), code('signin-again'), error);
    await assert.rejects(go({ status: 401, json: { error: { code: error } } }), code('signin-again'), error);
  }
  await assert.rejects(go({ status: 400, json: { error: 'invalid_client' } }), code('client'));
  await assert.rejects(go({ status: 503 }), code('network')); await assert.rejects(go({ status: 429 }), code('network'));
  await assert.rejects(go(new TypeError('fetch failed')), code('network'));
  await assert.rejects(go(new Response('<html>', { status: 200 })), code('network'));
  await assert.rejects(go({ json: { access_token: 'only-this' } }), code('network'), 'no refresh token to carry on with');
});

test('signing out revokes the refresh token', async () => {
  const ai = fakeOpenAI(), out = () => revoke({ clientId: 'oaiapp_1', refreshToken: 'fake-refresh-1', fetchImpl: ai.fetch });
  assert.equal(await out(), true); assert.deepEqual(ai.seen[0].body, { token: 'fake-refresh-1', token_type_hint: 'refresh_token', client_id: 'oaiapp_1' });
  ai.on['/api/accounts/oauth/revoke'] = () => ({ status: 500 }); assert.equal(await out(), false);
  ai.on['/api/accounts/oauth/revoke'] = () => new TypeError('fetch failed'); assert.equal(await out(), false);
});

test('no error repeats a code, verifier or token', async () => {
  const ai = fakeOpenAI(); ai.on[TOKEN] = b => ({ status: 400, json: { error: 'invalid_grant', error_description: JSON.stringify(b) } });
  for (const p of [exchangeCode({ code: 'secret-code', clientId: 'oaiapp_1', verifier: 'secret-verifier', redirectUri: R, fetchImpl: ai.fetch }), refreshTokens({ clientId: 'oaiapp_1', refreshToken: 'secret-refresh', fetchImpl: ai.fetch })]) {
    await assert.rejects(p, e => !/secret-/.test(`${e.message} ${e.stack} ${JSON.stringify(e)} ${e.cause || ''}`));
  }
});
