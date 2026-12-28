// Is this secret a TOKEN rather than an API key? No Node APIs: the sandboxed renderer imports this file, and so does the core.
//
// Tokens (OAuth access/refresh tokens, bot tokens) are not LLM API keys: they cannot be health-checked like one, must never
// sit in the fallback chain, and show up as "invalid" when an API-key checker tries them. They belong in the Tokens section.
//
// What counts, in order:
//   1. an OAuth token: a name with OAUTH and TOKEN/ACCESS/REFRESH (CLAUDE_CODE_OAUTH_TOKEN), a REFRESH_TOKEN, or an Anthropic
//      sk-ant-oat… / sk-ant-ort… value;
//   2. a Discord bot token, by its value shape or a name saying "Discord bot";
//   3. a Google Cloud setting (GOOGLE_CLOUD_PROJECT_ID, GCP_PROJECT…) whose value is not a Google API key;
//   4. a GitHub token: a ghp_/gho_/ghu_/ghs_/ghr_/github_pat_ value, or a GITHUB_…TOKEN / GH_…TOKEN name. Jacob asked
//      (2026-12-06) for these to live in Tokens. To route one to GitHub Models anyway, add it with "This is an API key";
//   5. a plain token: a name that ends in TOKEN (DISCORD_BOT_TOKEN, SLACK_BOT_TOKEN, ..._TOKEN_PROD, botToken), when the value is NOT recognised as a
//      key for a known API provider. HF_TOKEN and REPLICATE_API_TOKEN stay keys: those services take them as API keys.

/** A key that manages an account or organization instead of running a model, by the prefix its provider documents. */
export const isManagementSecret = (secret = '') => typeof secret === 'string' && /^(?:sk-admin-|sk-ant-admin|cfk_)/.test(secret);

const OAUTH_NAME = /OAUTH/i, OAUTH_TOKENISH = /TOKEN|ACCESS|REFRESH/i;
// ..._TOKEN, optionally followed by a number or environment word (DISCORD_BOT_TOKEN_2, _PROD), and camelCase (botToken).
const TOKEN_NAME = /(^|[_\-\s.])TOKEN([_\-](\d+|PROD|PRODUCTION|DEV|STAGING|STAGE|TEST|LOCAL|OLD|NEW|BACKUP|PRIMARY|SECONDARY))*$/i;
const CAMEL_TOKEN = /[a-z0-9]Token\d*$/;
// Names of services whose "token" is really their API key (the app has a health check for them).
const API_KEY_TOKENS = /HUGGING|(^|_)HF(_|$)|REPLICATE/i;
const GITHUB_TOKEN_VALUE = /^(gh[pousr]_|github_pat_)/;
const GITHUB_NAME = /GITHUB|(^|[_\-\s.])GH[_\-]/i;
const GITHUB_TOKEN_WORD = /(^|[_\-\s.])(TOKEN|PAT)([_\-\s.]|$)/i;   // any suffix: GITHUB_TOKEN_N8N, GH_PAT_CI
// A Discord bot token has its own shape (base64 bot id . timestamp . HMAC), so it is a token whatever it was called,
// e.g. a spreadsheet row "Discord bot" under an "API key" column. A name saying "Discord bot" is one too.
const DISCORD_BOT_VALUE = /^[MNO][A-Za-z0-9_-]{23,27}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,38}$/;
const DISCORD_BOT_NAME = /DISCORD.*(^|[^A-Z])BOT([^A-Z]|$)|(^|[^A-Z])BOT([^A-Z]|$).*DISCORD/i;
// Google Cloud settings (GOOGLE_CLOUD_PROJECT_ID, GOOGLE_CLOUD_PROJECT_NUMBER, GCP_PROJECT, GCLOUD_REGION) are cloud-service
// values, not AI Studio API keys: a key check only marks them "invalid". A Google API key (AIza…) under such a name stays a key.
const GOOGLE_CLOUD_NAME = /(^|[_\-\s.])(GOOGLE[_\-\s.]?CLOUD|GCLOUD|GCP)([_\-\s.]|$)|GOOGLE[_\-\s.]?PROJECT/i;

export const isOAuthToken = (name = '', value = '') =>
  (OAUTH_NAME.test(name) && OAUTH_TOKENISH.test(name)) || /REFRESH_TOKEN/i.test(name) || /^sk-ant-o(at|rt)\d*-/i.test(value);

export const oauthTokenField = (name = '', value = '') =>
  (/REFRESH/i.test(name) || /^sk-ant-ort/i.test(value) ? 'refreshToken' : 'accessToken');

/** Which token provider (see OAUTH_PROVIDERS) a token's name points to. */
export function tokenProviderFor(name = '', fallback = 'custom') {
  const n = String(name).toUpperCase();
  if (/CLOUDFLARE|(^|_)CF_/.test(n)) return 'cloudflare';
  if (/DISCORD/.test(n)) return 'discord';
  if (/OPENCLAW/.test(n)) return 'openclaw';
  if (/ANTHROPIC|CLAUDE/.test(n)) return 'anthropic';
  if (/OPENAI|CODEX/.test(n)) return 'openai';
  if (/GOOGLE|GEMINI/.test(n)) return 'google';
  if (/GITHUB|(^|_)GH_/.test(n)) return 'github';
  if (/MICROSOFT|AZURE/.test(n)) return 'microsoft';
  if (/SLACK/.test(n)) return 'slack';
  if (/NOTION/.test(n)) return 'notion';
  return fallback;
}

/**
 * Classify one secret. `providerKnown` is true when the value was recognised as a key for a known API provider
 * (by prefix), or the vault already stores it under one. Returns { provider, field } for a token, or null for an API key.
 */
export function classifyToken(name = '', value = '', { providerKnown = false } = {}) {
  if (isOAuthToken(name, value)) return { kind: 'oauth', provider: tokenProviderFor(name), field: oauthTokenField(name, value) };
  const n = String(name).trim();
  if (DISCORD_BOT_VALUE.test(String(value).trim()) || DISCORD_BOT_NAME.test(n)) return { kind: 'token', provider: 'discord', field: 'accessToken' };
  if (GOOGLE_CLOUD_NAME.test(n) && !API_KEY_VALUE.test(String(value).trim())) return { kind: 'token', provider: 'google', field: 'accessToken' };
  if (GITHUB_TOKEN_VALUE.test(String(value).trim()) || (GITHUB_NAME.test(n) && (GITHUB_TOKEN_WORD.test(n) || CAMEL_TOKEN.test(n))))
    return { kind: 'token', provider: 'github', field: 'accessToken' };
  if ((TOKEN_NAME.test(n) || CAMEL_TOKEN.test(n)) && !providerKnown && !API_KEY_TOKENS.test(name))
    return { kind: 'token', provider: tokenProviderFor(name), field: 'accessToken' };
  return null;
}

// Shapes that are API keys whatever the key is called.
const API_KEY_VALUE = /^(sk-|AIza|gsk_|csk-|xai-|r8_|hf_|nvapi-|pplx-|fw_|tvly-|owk_live_|ow_wks_live_|cf(ut|at|k)_)/;
// A bot, session or webhook token is never an API key, whatever provider it was filed under.
const NEVER_A_KEY = /(BOT|SESSION|WEBHOOK)[_\-]?TOKEN/i;

/** Does the key's own name say whose API key it is (TOGETHER_API_TOKEN under "together")? */
function namesProvider(name, provider) {
  const first = String(provider || '').toLowerCase().split(/[-_]/)[0];
  return first.length >= 3 && first !== 'custom' && String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(first);
}

/**
 * The same question for a stored key record. Filing it under a provider is not enough to make it an API key:
 * the value must look like one, or the name must name that provider.
 */
export function classifyKey(k) {
  if (!k || k.isApiKey) return null;   // the user said it is an API key when adding it
  const providerKnown = !!k.provider && k.provider !== 'custom' && !NEVER_A_KEY.test(k.name || '')
    && (API_KEY_VALUE.test(k.secret || '') || namesProvider(k.name, k.provider));
  return classifyToken(k.name, k.secret, { providerKnown });
}

/** Is this "API key" really a token? Token keys are never chained or routed. */
export const isTokenKey = (k) => !!classifyKey(k);
