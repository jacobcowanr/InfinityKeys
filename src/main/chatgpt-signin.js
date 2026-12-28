// One "Continue with ChatGPT" attempt: open the person's own browser, wait on this computer for its return, and finish.
// The listener is on 127.0.0.1 only, on a free port, for this one attempt. It never prints an address: they hold the code.
import http from 'node:http';
import { PlanError, authorizeUrl, exchangeCode, newAttempt, readCallback, revoke, verifyIdToken } from '../core/chatgpt-oauth.js';

const PATH = '/auth/callback';
const page = text => `<!doctype html><meta charset="utf-8"><title>InfinityKeys</title><body style="font:16px system-ui;margin:15vh auto;max-width:28em;text-align:center;color-scheme:light dark"><p>${text}</p>`;
const reply = (res, status, text) => res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", Connection: 'close' }).end(page(text));

/** account: a saved { clientId, email, idToken } to sign in again, or null. Resolves with { clientId, subject, email, tokens }. */
export async function signIn({ hostId, account = null, openBrowser, fetchImpl = fetch, signal, timeoutMs = 300_000, say = t => t }) {
  if (signal?.aborted) throw new PlanError('cancelled');
  const answer = (res, status, text) => reply(res, status, say(text)), attempt = newAttempt(), server = http.createServer(); let timer, onAbort, stopped = null;
  try {
    await new Promise((ok, bad) => { server.once('error', bad); server.listen(0, '127.0.0.1', ok); }).catch(() => { throw new PlanError('signin'); });
    const host = `127.0.0.1:${server.address().port}`, redirectUri = `http://${host}${PATH}`;
    return await new Promise((ok, bad) => {
      const stop = code => { stopped ||= new PlanError(code); bad(stopped); };
      onAbort = () => stop('cancelled');
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(stop, timeoutMs, 'timeout');
      let used = false;
      server.on('request', async (req, res) => {
        if (req.headers.host !== host) return answer(res, 400, 'This page only works from InfinityKeys.');
        const url = URL.parse(req.url, `http://${host}`);
        if (req.method !== 'GET' || url?.pathname !== PATH) return answer(res, 404, 'Nothing here.');
        if (used) return answer(res, 400, 'This sign-in was already used.');
        let back, tokens;
        try {
          back = readCallback(url, { attempt, account }); used = true;
          tokens = await exchangeCode({ ...back, verifier: attempt.verifier, redirectUri, fetchImpl });
          const who = await verifyIdToken(tokens.idToken, { clientId: back.clientId, nonce: attempt.nonce, fetchImpl });
          if (stopped) throw stopped;
          answer(res, 200, 'You can close this tab and go back to InfinityKeys.');
          ok({ clientId: back.clientId, ...who, tokens });
        } catch (e) {
          if (tokens?.refreshToken) revoke({ clientId: back.clientId, refreshToken: tokens.refreshToken, fetchImpl });   // nothing will keep these, so OpenAI should drop them
          const err = e instanceof PlanError ? e : new PlanError('signin');
          answer(res, 400, `${err.message} You can close this tab.`);
          if (err.code !== 'state') bad(err);   // a return that isn't ours never ends the wait for the real one
        }
      });
      Promise.resolve().then(() => openBrowser(authorizeUrl({ attempt, redirectUri, hostId, account }))).catch(() => stop('browser'));
    });
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort); server.close(); server.closeIdleConnections();
  }
}
