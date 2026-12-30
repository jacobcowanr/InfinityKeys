// "Sign in with ChatGPT" for ChatGPT plan use: OpenAI's OAuth flow for open-source, locally run apps.
// https://developers.openai.com/siwc/token-sharing-open-source/sign-in (a preview; the values below come from there.)
// This file only speaks the protocol. It stores nothing, logs nothing, and no error repeats a code or a token.
import crypto from 'node:crypto';

const ISSUER = 'https://auth.openai.com';
const AUTHORIZE = `${ISSUER}/api/accounts/authorize`, TOKEN = `${ISSUER}/api/accounts/oauth/token`, REVOKE = `${ISSUER}/api/accounts/oauth/revoke`, JWKS = `${ISSUER}/.well-known/jwks.json`;
const RESOURCE = 'https://api.openai.com/v1';
const REGISTER = 'dynamic_agent_client';   // only starts a first registration; OpenAI then issues the real client ID
export const PLAN_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN_SCOPE}`;
const LEEWAY = 60, WAIT = 20_000;

const SAY = {
  denied: 'ChatGPT plan use was not approved.', state: 'That sign-in did not belong to this attempt. Try again.', client: 'OpenAI did not accept this app\'s registration. Sign in again.',
  identity: 'The ChatGPT account could not be confirmed.', signin: 'The ChatGPT sign-in did not finish. Try again.', 'signin-again': 'Sign in to ChatGPT again.', network: 'OpenAI could not be reached. Try again.',
  consent: 'Allow InfinityKeys to use your ChatGPT plan, then try again.', cancelled: 'The ChatGPT sign-in was stopped.', timeout: 'The ChatGPT sign-in took too long. Try again.', browser: 'Your browser could not be opened. Try again.',
};
export class PlanError extends Error {
  constructor(code, message = SAY[code] || SAY.signin, requestId = '') { super(message); this.name = 'PlanError'; this.code = code; this.requestId = requestId; }
}

const random = () => crypto.randomBytes(32).toString('base64url');
export function newAttempt() {
  const verifier = random();
  return { state: random(), nonce: random(), verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}

/** The page to open in the browser. It can hold an ID token, so it must never be logged. account: { clientId, email, idToken } to sign in again. */
export function authorizeUrl({ attempt, redirectUri, hostId, account = null }) {
  const p = new URLSearchParams({ client_id: account?.clientId || REGISTER, ext_agent_host_id: hostId, response_type: 'code', redirect_uri: redirectUri, scope: SCOPE, resource: RESOURCE,
    state: attempt.state, nonce: attempt.nonce, code_challenge_method: 'S256', code_challenge: attempt.challenge });
  if (!account?.clientId) p.set('agent_name_hint', 'InfinityKeys');
  if (account?.idToken) p.set('id_token_hint', account.idToken);
  if (account?.email) p.set('login_hint', account.email);
  return `${AUTHORIZE}?${p}`;
}

const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };

/** Reads the browser's return. The state is checked before anything else in it is believed. */
export function readCallback(url, { attempt, account = null }) {
  const p = new URL(url).searchParams;
  if (!same(p.get('state'), attempt.state) || (p.has('iss') && p.get('iss') !== ISSUER)) throw new PlanError('state');
  if (p.has('error')) throw new PlanError(p.get('error') === 'access_denied' ? 'denied' : 'signin');
  const code = p.get('code'), issued = p.get('client_id'), clientId = account?.clientId || issued;
  if (!code) throw new PlanError('signin');
  if (!clientId || clientId === REGISTER || (issued && issued !== clientId)) throw new PlanError('client');
  return { code, clientId };
}

const wait = () => AbortSignal.timeout(WAIT);
const post = (fetchImpl, url, form) => fetchImpl(url, { method: 'POST', redirect: 'error', signal: wait(), headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: new URLSearchParams(form).toString() });
const SPENT = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);

async function tokenRequest(form, { fetchImpl, now }) {
  let res, j; try { res = await post(fetchImpl, TOKEN, form); j = await res.json().catch(() => null); } catch { throw new PlanError('network'); }
  if (!res.ok) {
    const why = typeof j?.error === 'string' ? j.error : j?.error?.code;
    throw new PlanError(SPENT.has(why) ? 'signin-again' : why === 'invalid_client' ? 'client' : 'network');
  }
  if (typeof j?.access_token !== 'string' || !j.access_token) throw new PlanError('network');
  return { accessToken: j.access_token, refreshToken: j.refresh_token || '', idToken: j.id_token || '', scopes: typeof j.scope === 'string' ? j.scope.split(' ').filter(Boolean) : null, expiresAt: now() + (Number(j.expires_in) || 3600) * 1000 };
}
export const exchangeCode = ({ code, clientId, verifier, redirectUri, fetchImpl = fetch, now = Date.now }) =>
  tokenRequest({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri, resource: RESOURCE }, { fetchImpl, now });
/** scopes is null when OpenAI didn't repeat them: the grant is unchanged. */
export async function refreshTokens({ clientId, refreshToken, fetchImpl = fetch, now = Date.now }) {
  const t = await tokenRequest({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken, resource: RESOURCE }, { fetchImpl, now });
  if (!t.refreshToken) throw new PlanError('network');
  return t;
}
/** True once OpenAI confirms the sign-in has ended. */
export async function revoke({ clientId, refreshToken, fetchImpl = fetch }) {
  try { return (await post(fetchImpl, REVOKE, { token: refreshToken, token_type_hint: 'refresh_token', client_id: clientId })).status === 200; } catch { return false; }
}

const jwks = new WeakMap();   // fetchImpl -> OpenAI's public signing keys
async function signingKey(kid, fetchImpl) {
  const find = () => jwks.get(fetchImpl)?.find(k => k.kid === kid && k.kty === 'RSA');
  if (!find()) {
    let j; try { const res = await fetchImpl(JWKS, { redirect: 'error', signal: wait() }); if (!res.ok) throw 0; j = await res.json(); } catch { throw new PlanError('network'); }
    jwks.set(fetchImpl, Array.isArray(j?.keys) ? j.keys : []);
  }
  return find();
}
/** Who signed in, from an ID token OpenAI really issued to this app for this attempt. */
export async function verifyIdToken(idToken, { clientId, nonce, fetchImpl = fetch, now = Date.now }) {
  const bad = () => new PlanError('identity'), parts = String(idToken || '').split('.');
  let head, body; try { [head, body] = parts.slice(0, 2).map(p => JSON.parse(Buffer.from(p, 'base64url').toString('utf8'))); } catch { throw bad(); }
  if (parts.length !== 3 || head?.alg !== 'RS256' || typeof head.kid !== 'string' || !head.kid || !body) throw bad();
  const jwk = await signingKey(head.kid, fetchImpl); if (!jwk) throw bad();
  let ok = false; try { ok = crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url')); } catch {}
  const t = now() / 1000, aud = [].concat(body.aud);
  if (!ok || body.iss !== ISSUER || aud.length !== 1 || aud[0] !== clientId || !same(body.nonce, nonce)) throw bad();
  if (!(body.exp > t - LEEWAY) || !(body.iat < t + LEEWAY) || (body.nbf !== undefined && !(body.nbf < t + LEEWAY))) throw bad();
  if (typeof body.sub !== 'string' || !body.sub.trim()) throw bad();
  return { subject: body.sub, email: typeof body.email === 'string' ? body.email : '' };
}
