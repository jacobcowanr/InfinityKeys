// Text that is allowed on a key row. No Node APIs: the sandboxed renderer imports this file.
// A provider's error body often repeats part of the key and a "find your API key" link.
// That body is not part of the key.

const KEYISH = /(?:sk-[A-Za-z0-9*_\-]{4,}|rk-[A-Za-z0-9*_\-]{4,}|pk-[A-Za-z0-9*_\-]{4,}|ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|AIza[0-9A-Za-z*_\-]{8,}|hf_[A-Za-z0-9]+|xai-[A-Za-z0-9*_\-]+|tvly-[A-Za-z0-9*_\-]+|tok_[A-Za-z0-9*_\-]+|cf(?:ut|at|k|oat)_[A-Za-z0-9*_\-]+)/g;
const URLISH = /https?:\/\/\S+/gi;
const ESSAY = /find your api key|incorrect api key provided/i;
const JUNK_TAG = /^(openai[-\s]?compatible|chain-ready)$/i;

/** One short sentence. Drops the provider essay after " — ", key echoes, and URLs. */
export function statusLine(message) {
  if (!message) return '';
  let t = String(message).split(' — ')[0];
  t = t.replace(KEYISH, '').replace(URLISH, '');
  t = t.replace(/\s+/g, ' ').replace(/\s+([.,;:])/g, '$1').trim();
  if (ESSAY.test(t)) return 'Rejected by provider (revoked, expired or wrong key)';
  return t.slice(0, 180);
}

/** Catalog names end with a disambiguator, e.g. "Google AI Studio (Gemini)". The key does not. */
export function shortProviderName(name) {
  return String(name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
}

/**
 * Provider text for a key row. Empty when the key name already starts with that provider,
 * so "OpenAI (old)" does not also say "OpenAI".
 */
export function providerBit(keyName, providerName) {
  const s = shortProviderName(providerName);
  if (!s) return '';
  const n = String(keyName || '').trim().toLowerCase();
  const sl = s.toLowerCase();
  if (n === sl || n.startsWith(`${sl} `) || n.startsWith(`${sl}(`)) return '';
  return s;
}

/** Tags the user set. Capability stamps such as "chain-ready" are not part of the key. */
export function visibleTags(tags) {
  return (Array.isArray(tags) ? tags : []).filter(t => t && !JUNK_TAG.test(String(t).trim()));
}
