// The person's own ChatGPT plan, for Agent Workspace: sign in, keep the token fresh, list the models, sign out.
// Everything here stays in the main process and talks to OpenAI directly. The gateway, MCP and CLI never see it.
import { responseFailure } from '../agent-workspace/chatgpt-errors.js';
import { clearTokens, hostId, publicAccounts, removeAccount, saveSignIn, saveTokens, setActive, setWelcomed } from '../core/chatgpt-accounts.js';
import { PlanError, refreshTokens, revoke } from '../core/chatgpt-oauth.js';
import { vaultFile } from '../core/paths.js';
import { signIn } from './chatgpt-signin.js';

const MODELS = 'https://api.openai.com/v1/models', EARLY = 5 * 60_000, KEEP = 10 * 60_000;

export function createChatgptPlan({ vault, openBrowser, requireUnlock, audit, fetchImpl = fetch, now = Date.now, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const refreshing = new Map(), lists = new Map(); let attempt = null;
  const stored = () => vault.read().chatgptPlan || { activeId: '', accounts: [] };
  const active = () => { const p = stored(); return p.accounts.find(a => a.id === p.activeId); };
  const drop = (clientId, refreshToken) => refreshToken && revoke({ clientId, refreshToken, fetchImpl });

  /** say: puts the words on the browser's last page in the app's language. */
  async function connect(accountId = null, { say } = {}) {
    attempt?.abort(); const mine = attempt = new AbortController(), profile = vaultFile();
    try {
      await requireUnlock('use your ChatGPT plan');
      if (mine.signal.aborted) throw new PlanError('cancelled');
      const account = accountId ? stored().accounts.find(a => a.id === accountId) : null;
      if (accountId && !account) throw new Error('ChatGPT account not found');
      const r = await signIn({ hostId: hostId(vault), account, openBrowser, fetchImpl, signal: mine.signal, say });
      try {
        if (mine.signal.aborted || profile !== vaultFile()) throw new PlanError('cancelled');
        saveSignIn(vault, r, { expectId: accountId });
      } catch (e) { drop(r.clientId, r.tokens.refreshToken); throw e; }
      audit({ event: 'chatgpt_connected' });
      return publicAccounts(vault);
    } finally { if (attempt === mine) attempt = null; }
  }

  // A refresh token works once, so there is only ever one refresh per account, and its answer is saved even if the app locks meanwhile.
  function refresh(a) {
    const profile = vaultFile(), key = `${profile} ${a.id}`;
    if (!refreshing.has(key)) refreshing.set(key, (async () => {
      const here = () => { if (profile !== vaultFile()) throw new PlanError('cancelled'); };
      try { const t = await refreshTokens({ clientId: a.clientId, refreshToken: a.refreshToken, fetchImpl, now }); here(); saveTokens(vault, a.id, t); }
      catch (e) { here(); if (e.code === 'signin-again') clearTokens(vault, a.id, 'signin'); throw e; }
    })().finally(() => refreshing.delete(key)));
    return refreshing.get(key);
  }

  function usable() {
    const a = active();
    if (a?.state === 'consent') throw new PlanError('consent');
    if (!a?.refreshToken) throw new PlanError('signin-again');
    return a;
  }
  /** A token for the active account. force: OpenAI just refused the last one. */
  async function token({ force = false } = {}) {
    let a = usable();
    if (force || a.expiresAt - now() < EARLY) { const { id } = a; await refresh(a); a = usable(); if (a.id !== id) throw new PlanError('cancelled'); }
    return { accountId: a.id, accessToken: a.accessToken };
  }

  async function models() {
    let t = await token(); const kept = lists.get(t.accountId);
    if (kept && now() - kept.at < KEEP) return kept.models;
    const get = async () => { try { return await fetchImpl(MODELS, { redirect: 'error', signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${t.accessToken}`, Accept: 'application/json' } }); } catch { throw new PlanError('network'); } };
    let res = await get();
    if (res.status === 401) { t = await token({ force: true }); res = await get(); }
    if (!res.ok) throw await responseFailure(res);
    const j = await res.json().catch(() => null); if (!Array.isArray(j?.models)) throw new PlanError('network');
    const list = j.models.filter(m => m?.visibility === 'list' && typeof m.slug === 'string' && m.slug).map(m => ({ id: m.slug, name: String(m.display_name || m.slug) }));
    lists.set(t.accountId, { at: now(), models: list });
    return list;
  }

  /** revoked: false means OpenAI didn't confirm it. Either way the tokens are gone from here. */
  async function signOut(id) {
    const profile = vaultFile(); await refreshing.get(`${profile} ${id}`)?.catch(() => {});
    const a = stored().accounts.find(x => x.id === id); if (!a) throw new Error('ChatGPT account not found');
    if (a.refreshToken) clearTokens(vault, id);
    lists.delete(id); let revoked = !a.refreshToken;
    for (let i = 0; !revoked && i < 3; i++) { if (i) await sleep(500 * i); revoked = await drop(a.clientId, a.refreshToken); }
    audit({ event: 'chatgpt_signed_out', ok: revoked });
    return { revoked };
  }
  async function signOutAll() {
    const all = await Promise.all(stored().accounts.filter(a => a.refreshToken).map(a => signOut(a.id)));
    return { revoked: all.every(r => r.revoked) };
  }

  return {
    connect, token, models, signOut, signOutAll, fetch: fetchImpl,
    cancel() { attempt?.abort(); attempt = null; },
    use: id => setActive(vault, id), remove: id => removeAccount(vault, id), welcomed: id => setWelcomed(vault, id),
    state: () => ({ accounts: publicAccounts(vault), connecting: !!attempt }),
    /** Lock, quit, profile switch. Resolves once a refresh already on its way is saved, so wait for it before switching profile. */
    async stopAll() { attempt?.abort(); attempt = null; lists.clear(); await Promise.allSettled([...refreshing.values()]); },
  };
}
