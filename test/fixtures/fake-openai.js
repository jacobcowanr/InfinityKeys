// A stand-in for auth.openai.com and api.openai.com. Every token is fake and nothing leaves this computer.
import crypto from 'node:crypto';
import http from 'node:http';

export const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const b64 = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const pair = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

/** on[path] = (body, request) => ({ status, json }) | Error | undefined (undefined: the normal answer). */
export function fakeOpenAI() {
  const keys = pair(), stranger = pair(), seen = []; let turn = 0;
  const o = {
    seen, on: {}, kid: 'k1', clientId: 'oaiapp_1', subject: 'user-1', email: 'a@example.com', nonce: '', scope: SCOPES,
    count: path => seen.filter(s => s.path === path).length,
    forget: () => { seen.length = 0; },
    idToken(claims = {}, { alg = 'RS256', kid = o.kid, forged = false } = {}) {
      const now = Math.floor(Date.now() / 1000);
      const body = `${b64({ alg, kid, typ: 'JWT' })}.${b64({ iss: 'https://auth.openai.com', aud: o.clientId, sub: o.subject, email: o.email, nonce: o.nonce, iat: now, exp: now + 3600, ...claims })}`;
      return `${body}.${crypto.sign('sha256', Buffer.from(body), (forged ? stranger : keys).privateKey).toString('base64url')}`;
    },
    tokens() { turn++; return { access_token: `fake-access-${turn}`, refresh_token: `fake-refresh-${turn}`, id_token: o.idToken(), token_type: 'Bearer', expires_in: 3600, scope: o.scope }; },
    async fetch(url, init = {}) {
      const u = new URL(url), form = /form-urlencoded/.test(new Headers(init.headers).get('content-type') || '');
      const body = form ? Object.fromEntries(new URLSearchParams(String(init.body))) : init.body ? JSON.parse(init.body) : null;
      const req = { host: u.host, path: u.pathname, method: init.method || 'GET', headers: Object.fromEntries(new Headers(init.headers)), body, redirect: init.redirect, signal: init.signal };
      seen.push(req); init.signal?.throwIfAborted();
      const custom = await o.on[u.pathname]?.(body, req);
      if (custom instanceof Error) throw custom;
      if (custom instanceof Response) return custom;
      if (custom) return Response.json(custom.json ?? {}, { status: custom.status ?? 200 });
      if (u.href === 'https://auth.openai.com/.well-known/jwks.json') return Response.json({ keys: [{ ...keys.publicKey.export({ format: 'jwk' }), kid: o.kid, alg: 'RS256', use: 'sig' }] });
      if (u.href === 'https://auth.openai.com/api/accounts/oauth/token') return Response.json(o.tokens());
      if (u.href === 'https://auth.openai.com/api/accounts/oauth/revoke') return new Response('', { status: 200 });
      if (u.href === 'https://api.openai.com/v1/models') return Response.json({ models: [{ slug: 'gpt-b', display_name: 'GPT B', visibility: 'list' }, { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' }, { slug: 'gpt-a', display_name: 'GPT A', visibility: 'list' }] });
      throw new Error(`unexpected request: ${u.host}${u.pathname}`);
    },
  };
  return o;
}

/** The same stand-in as a server, for the real app in UI tests: /auth and /api are the two hosts, /browser is the person's browser. ai.browse: false leaves the sign-in page open; a function changes what comes back. */
export async function serveOpenAI(ai) {
  const srv = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c); const body = Buffer.concat(chunks).toString();
    if (req.url === '/browser') {
      res.end(); if (ai.browse === false) return;
      const q = new URL(body).searchParams; ai.nonce = q.get('nonce');
      return void fetch(`${q.get('redirect_uri')}?${new URLSearchParams({ state: q.get('state'), client_id: ai.clientId, ...(ai.browse?.() || { code: 'c' }) })}`).catch(() => {});
    }
    const gone = new AbortController(); res.on('close', () => gone.abort());
    try {
      const [, host, rest] = req.url.match(/^\/(auth|api)(\/.*)$/);
      const r = await ai.fetch(`https://${host}.openai.com${rest}`, { method: req.method, headers: req.headers, signal: gone.signal, ...(body && { body }) });
      res.writeHead(r.status, { 'Content-Type': r.headers.get('content-type') || 'application/json' });
      for await (const part of r.body || []) res.write(part);
      res.end();
    } catch { res.destroy(); }
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise(r => { srv.close(r); srv.closeAllConnections(); }) };
}
