// OAuth tokens: an access token (and usually a refresh token) with its expiry, scopes and, optionally, the app's
// client ID and secret. Stored encrypted in the vault next to API keys, but never part of the LLM fallback chain
// and never sent anywhere by InfinityKeys: this is a safe place to keep them. Secret fields only leave the main
// process via the clipboard (after an unlock check), like cloud credentials.
import crypto from 'node:crypto';

// `get` says where a token really comes from. It is shown in the Add-token dialog and on keys that were filed as API keys by mistake.
// A command is run in Terminal; a url is the provider's own console page for OAuth apps. Providers with neither have no single place to point at.
export const OAUTH_PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic / Claude Code', get: { command: 'claude setup-token', note: 'Run this in Terminal and sign in with your Claude account. It prints a token that starts with sk-ant-oat01-: paste it as the access token. It does not come from the Anthropic API-keys page.' } },
  { id: 'openai', name: 'OpenAI / Codex', get: { note: 'OpenAI has no page that hands out OAuth tokens. Sign in with the tool that uses it (for example Codex) and copy the token from there. The OpenAI API-keys page makes API keys, not OAuth tokens.' } },
  { id: 'google', name: 'Google', get: { url: 'https://console.cloud.google.com/apis/credentials', urlLabel: 'Google Cloud credentials', note: 'Your OAuth client ID and secret live here. Access and refresh tokens come from signing in through that client.' } },
  { id: 'github', name: 'GitHub', get: { url: 'https://github.com/settings/developers', urlLabel: 'GitHub OAuth apps', note: 'Your OAuth apps (client ID and secret) live here. Access tokens come from authorising one of them.' } },
  { id: 'microsoft', name: 'Microsoft', get: { url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade', urlLabel: 'Microsoft app registrations', note: 'Your app registrations (client ID and secret) live here. Tokens come from signing in through the app.' } },
  { id: 'cloudflare', name: 'Cloudflare API token', get: { url: 'https://dash.cloudflare.com/profile/api-tokens', urlLabel: 'Cloudflare API tokens', note: 'Create a scoped Cloudflare API token in your dashboard, then paste it as the access token. InfinityKeys stores it in Tokens and does not send it to Cloudflare.' } },
  { id: 'slack', name: 'Slack', get: { url: 'https://api.slack.com/apps', urlLabel: 'Slack apps', note: 'Open your app, then OAuth & Permissions for its tokens.' } },
  { id: 'notion', name: 'Notion', get: { url: 'https://www.notion.so/profile/integrations', urlLabel: 'Notion integrations', note: 'Open your integration for its client ID, secret and tokens.' } },
  { id: 'discord', name: 'Discord bot', get: { url: 'https://discord.com/developers/applications', urlLabel: 'Discord developer portal', note: 'Open your application, then Bot, then Reset Token to see the bot token once.' } },
  { id: 'openclaw', name: 'OpenClaw', get: { note: 'OpenClaw has no console page that hands out tokens. Copy the gateway token from the app or config that uses it and paste it here.' } },
  { id: 'custom', name: 'Other / custom' }
];


export const OAUTH_FIELDS = [
  { id: 'accessToken', label: 'Access token', secret: true },
  { id: 'refreshToken', label: 'Refresh token', secret: true },
  { id: 'clientId', label: 'Client ID', secret: false, partial: true },
  { id: 'clientSecret', label: 'Client secret', secret: true },
  { id: 'scopes', label: 'Scopes', secret: false },
  { id: 'expiresAt', label: 'Expires', secret: false }
];
const FIELD_IDS = OAUTH_FIELDS.map(f => f.id);
export const oauthProvider = (id) => OAUTH_PROVIDERS.find(p => p.id === id) || OAUTH_PROVIDERS.find(p => p.id === 'custom');

function maskField(f, v) {
  if (!v) return '';
  if (f.secret) return v.length > 8 ? `••••••••${v.slice(-4)}` : '••••';
  if (f.partial) return v.length > 8 ? `${v.slice(0, 4)}…${v.slice(-4)}` : '••••';
  return v;
}

/** Where a token stands against its expiry date: none | ok | soon (within 14 days) | expired. */
export function expiryInfo(iso, now = Date.now()) {
  if (!iso) return { state: 'none' };
  const ms = Date.parse(iso); if (!Number.isFinite(ms)) return { state: 'none' };
  const days = Math.floor((ms - now) / 86_400_000);
  if (ms <= now) return { state: 'expired', daysAgo: Math.max(0, Math.ceil((now - ms) / 86_400_000)), at: iso };
  return { state: days <= 14 ? 'soon' : 'ok', daysLeft: days, at: iso };
}

/** Clean a user/importer-supplied token. Throws a plain message the dialog can show. */
export function normalizeOAuth(input = {}, prev = null) {
  const fields = { ...(prev?.fields || {}) };
  for (const id of FIELD_IDS) if (input.fields?.[id] !== undefined) fields[id] = String(input.fields[id] ?? '').trim();
  fields.accessToken = (fields.accessToken || '').replace(/^Bearer\s+/i, '');            // people paste "Bearer abc…"
  for (const f of OAUTH_FIELDS.filter(x => x.secret)) {
    const v = fields[f.id]; if (!v) continue;
    if (/\s/.test(v)) throw new Error(`${f.label} must be one token, with no spaces or line breaks`);
    if (v.length < 8) throw new Error(`${f.label} looks too short to be a token`);
  }
  if (fields.scopes) fields.scopes = fields.scopes.split(/[\s,]+/).filter(Boolean).join(' ').slice(0, 500);
  if (fields.expiresAt) {
    const t = Date.parse(fields.expiresAt);
    if (!Number.isFinite(t)) throw new Error('Expiry must be a date, for example 2027-03-01');
    fields.expiresAt = new Date(t).toISOString();
  }
  if (!fields.accessToken && !fields.refreshToken) throw new Error('Add an access token or a refresh token');
  const provider = OAUTH_PROVIDERS.some(p => p.id === input.provider) ? input.provider : prev?.provider || 'custom';
  const name = String(input.name ?? prev?.name ?? '').trim() || `${oauthProvider(provider).name} token`;
  return { provider, name: name.slice(0, 100), fields, notes: String(input.notes ?? prev?.notes ?? '').slice(0, 2000) };
}

export function newOAuthToken(input) {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), ...normalizeOAuth(input), createdAt: now, updatedAt: now };
}

/** Safe view for the renderer and lists: secret fields masked, flags for which fields are set. */
export function publicOAuth(t, now = Date.now()) {
  const fields = {}; const has = {};
  for (const f of OAUTH_FIELDS) { fields[f.id] = maskField(f, t.fields?.[f.id] || ''); has[f.id] = !!t.fields?.[f.id]; }
  return { id: t.id, name: t.name, provider: t.provider, providerName: oauthProvider(t.provider).name, fields, has, notes: t.notes || '',
    expiry: expiryInfo(t.fields?.expiresAt, now), createdAt: t.createdAt, updatedAt: t.updatedAt };
}
