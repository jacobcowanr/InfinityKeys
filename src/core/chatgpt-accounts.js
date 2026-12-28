// The ChatGPT accounts this profile signed in with, for using a ChatGPT plan in Agent Workspace.
// They are not in the Tokens list: that list can be copied, exported and backed up, and these must stay on this computer.
import crypto from 'node:crypto';
import { PLAN_SCOPE, PlanError } from './chatgpt-oauth.js';

export const emptyPlan = () => ({ hostId: '', activeId: '', accounts: [] });
const room = d => (d.chatgptPlan ||= emptyPlan());
const find = (d, id) => { const a = room(d).accounts.find(x => x.id === id); if (!a) throw new Error('ChatGPT account not found'); return a; };

function putTokens(a, t) {
  Object.assign(a, { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: t.expiresAt, idToken: t.idToken || a.idToken || '', scopes: t.scopes || a.scopes || [] });
  a.planEnabled = a.scopes.includes(PLAN_SCOPE); a.state = a.planEnabled ? 'connected' : 'consent';
}

/** A random ID OpenAI uses to recognise this installation. It says nothing about the computer or the person. */
export function hostId(vault) {
  return vault.read().chatgptPlan?.hostId || vault.mutate(d => (room(d).hostId ||= `urn:uuid:${crypto.randomUUID()}`));
}
/** expectId: the account being signed in to again. Another person's sign-in must not replace it. */
export function saveSignIn(vault, { clientId, subject, email, tokens }, { expectId = null } = {}) {
  return vault.mutate(d => {
    const p = room(d); let a = p.accounts.find(x => x.clientId === clientId && x.subject === subject);
    if (expectId && a?.id !== expectId) throw new PlanError('identity', 'That is a different ChatGPT account. Nothing was changed.');
    if (!a) p.accounts.push(a = { id: crypto.randomUUID(), clientId, subject, welcomed: false });
    a.email = email || a.email || ''; putTokens(a, tokens); p.activeId = a.id;
    return structuredClone(a);
  });
}
export const saveTokens = (vault, id, tokens) => vault.mutate(d => putTokens(find(d, id), tokens));
export const setState = (vault, id, state) => vault.mutate(d => { find(d, id).state = state; });
export const setActive = (vault, id) => vault.mutate(d => { find(d, id); room(d).activeId = id; });
export const setWelcomed = (vault, id) => vault.mutate(d => { find(d, id).welcomed = true; });
/** state 'out': the person signed out, so every token goes. 'signin': OpenAI ended it, and the ID token stays as the hint for signing in again. Who it was always stays. */
export const clearTokens = (vault, id, state = 'out') => vault.mutate(d => { Object.assign(find(d, id), { accessToken: '', refreshToken: '', expiresAt: 0, state, ...(state === 'out' && { idToken: '' }) }); });

/** Takes a signed-out account off the list. One that still has a sign-in must be signed out first, so OpenAI hears about it. */
export const removeAccount = (vault, id) => vault.mutate(d => {
  if (find(d, id).refreshToken) throw new Error('Sign out first.');
  const p = room(d); p.accounts = p.accounts.filter(a => a.id !== id); if (p.activeId === id) p.activeId = p.accounts.find(a => a.refreshToken)?.id || '';
});

/** What the page may see. */
export function publicAccounts(vault) {
  const p = vault.read().chatgptPlan || emptyPlan(), used = new Map();
  return p.accounts.map(a => {
    const name = a.email || 'ChatGPT account', n = (used.get(name) || 0) + 1; used.set(name, n);
    return { id: a.id, label: n > 1 ? `${name} (${n})` : name, email: a.email, active: a.id === p.activeId, planEnabled: !!a.planEnabled, state: a.state, welcomed: !!a.welcomed };
  });
}
