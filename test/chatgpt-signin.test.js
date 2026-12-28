// One browser sign-in, start to finish, with a pretend browser and a fake OpenAI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { fakeOpenAI } from './fixtures/fake-openai.js';
import { signIn } from '../src/main/chatgpt-signin.js';

const H = 'urn:uuid:00000000-0000-4000-8000-000000000000', TOKEN = '/api/accounts/oauth/token';
const code = c => e => { assert.equal(e.name, 'PlanError'); assert.equal(e.code, c); return true; };

/** A pretend browser: takes the sign-in page's address and comes back to the app the way OpenAI would. */
function browser(ai, { before, params = {} } = {}) {
  const b = { redirect: '', back: '', page: null };
  b.open = url => b.done = (async () => {
    const q = new URL(url).searchParams; ai.nonce = q.get('nonce'); b.redirect = q.get('redirect_uri');
    b.back = `${b.redirect}?${new URLSearchParams({ code: 'secret-code', state: q.get('state'), client_id: ai.clientId, ...params })}`;
    await before?.(b, q);
    b.page = await fetch(b.back); b.text = await b.page.text();
  })();
  return b;
}
const start = async (ai, b, o = {}) => { try { return await signIn({ hostId: H, account: null, openBrowser: b.open, fetchImpl: ai.fetch, timeoutMs: 3000, ...o }); } finally { await b.done?.catch(() => {}); } };

test('the listener is loopback only, answers one callback and closes', async () => {
  const ai = fakeOpenAI(), b = browser(ai), r = await start(ai, b);
  assert.equal(r.clientId, 'oaiapp_1'); assert.equal(r.subject, 'user-1'); assert.equal(r.email, 'a@example.com'); assert.equal(r.tokens.accessToken, 'fake-access-1');
  assert.match(b.redirect, /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/);
  assert.equal(ai.seen.find(s => s.path === TOKEN).body.redirect_uri, b.redirect);
  await assert.rejects(fetch(b.redirect));
});

test('the finished page keeps nothing', async () => {
  const ai = fakeOpenAI(), b = browser(ai), r = await start(ai, b);
  assert.equal(b.page.status, 200); assert.match(b.text, /close this tab and go back to InfinityKeys/);
  for (const secret of ['secret-code', r.tokens.accessToken, r.tokens.refreshToken, 'state=', 'oaiapp_1']) assert.ok(!b.text.includes(secret), secret);
  assert.equal(b.page.headers.get('cache-control'), 'no-store'); assert.equal(b.page.headers.get('referrer-policy'), 'no-referrer');
  assert.match(b.page.headers.get('content-security-policy'), /default-src 'none'/);
});

test('anything that is not the real return is turned away and the wait goes on', async () => {
  const ai = fakeOpenAI(), seen = [];
  const raw = (url, headers = {}, method = 'GET') => new Promise((ok, bad) => { const r = http.request(url, { headers, method }, res => { res.resume(); ok(res.statusCode); }); r.on('error', bad); r.end(); });
  const b = browser(ai, { before: async b => {
    seen.push(await raw(b.back.replace(/state=[^&]+/, 'state=wrong')));
    seen.push(await raw(b.redirect.replace('/auth/callback', '/favicon.ico')));
    seen.push(await raw(b.back, { Host: 'evil.example' }));
    seen.push(await raw(b.back, {}, 'POST'));
  } });
  const r = await start(ai, b);
  assert.deepEqual(seen, [400, 404, 400, 404]); assert.equal(r.subject, 'user-1'); assert.equal(ai.count(TOKEN), 1);
});

test('stopping it closes the port, and a late return does nothing', async () => {
  const ai = fakeOpenAI(), stop = new AbortController(), b = browser(ai, { before: () => { stop.abort(); return new Promise(r => setTimeout(r, 30)); } });
  let late; const open = b.open; b.open = url => { late = open(url).catch(e => e); };
  await assert.rejects(start(ai, b, { signal: stop.signal }), code('cancelled'));
  assert.ok(await late instanceof Error, 'the port is closed'); assert.equal(ai.count(TOKEN), 0);
  await assert.rejects(start(ai, b, { signal: stop.signal }), code('cancelled'), 'already stopped before it began');
});

test('stopping it during the exchange still gives no account', async () => {
  const ai = fakeOpenAI(), stop = new AbortController(); ai.on[TOKEN] = () => { stop.abort(); };
  await assert.rejects(start(ai, browser(ai), { signal: stop.signal }), code('cancelled'));
  assert.equal(ai.count('/api/accounts/oauth/revoke'), 1, 'nothing would hold those tokens, so OpenAI is told to drop them');
});

test('a malformed address cannot break the wait', async () => {
  const ai = fakeOpenAI(); let first = '';
  const b = browser(ai, { before: b => new Promise((ok, bad) => { const u = new URL(b.redirect), s = net.connect(u.port, u.hostname, () => s.write(`GET // HTTP/1.1\r\nHost: ${u.host}\r\nConnection: close\r\n\r\n`)); s.on('data', d => { first ||= String(d).split('\r\n')[0]; }); s.on('close', ok); s.on("error", bad); s.setTimeout(1000, () => s.destroy()); }) });
  assert.equal((await start(ai, b)).subject, 'user-1'); assert.match(first, / 404 /);
});

test('it gives up after a while, and says why it failed', async () => {
  const ai = fakeOpenAI();
  await assert.rejects(signIn({ hostId: H, account: null, openBrowser() {}, fetchImpl: ai.fetch, timeoutMs: 50 }), code('timeout'));
  await assert.rejects(signIn({ hostId: H, account: null, openBrowser() { throw new Error('no browser'); }, fetchImpl: ai.fetch }), code('browser'));
  const no = browser(ai); no.open = async url => { const q = new URL(url).searchParams; no.page = await fetch(`${q.get('redirect_uri')}?error=access_denied&state=${q.get('state')}`); };
  await assert.rejects(start(ai, no), code('denied')); assert.equal(ai.count(TOKEN), 0);
  const other = browser(ai, { before: () => { ai.nonce = 'someone-elses'; } });
  await assert.rejects(start(ai, other), code('identity')); assert.doesNotMatch(other.text, /You can close this tab and go back/);
});

test('signing in again sends the saved client and needs none back', async () => {
  const ai = fakeOpenAI(); let asked;
  const b = browser(ai, { before: (b, q) => { asked = q.get('client_id'); b.back = b.back.replace(/&client_id=[^&]+/, ''); } });
  assert.equal((await start(ai, b, { account: { clientId: 'oaiapp_1', email: '', idToken: '' } })).clientId, 'oaiapp_1'); assert.equal(asked, 'oaiapp_1');
});
