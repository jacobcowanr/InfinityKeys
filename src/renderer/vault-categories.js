// Which vault tab a stored key belongs to. Pure (like uncensored.js), so it is unit-tested.
//
// Tabs, in display order: All keys, then one tab per category. A key is filed by, in order:
//   1. a category set by hand in the Add/Edit form (it outranks every rule below);
//   2. an explicit tag: ssh, scraper/scrapers/scraping, secret/secrets, token/tokens;
//   3. "ssh" in the name or purpose;
//   4. uncensored (the existing name/tag rule in uncensored.js);
//   5. a token the core already classified (publicKey sets `token` on those);
//   6. a web-scraper key: a search/scraping provider, the catalog's "search" category, or a scraper name;
//   7. a secret/password/credential in the name or purpose;
//   8. otherwise a regular key.
// Every key lands in exactly one tab, so the counts always add up to the total.
import { isUncensored } from './uncensored.js';

export const VAULT_TABS = [
  { id: 'all', label: 'All keys' },
  { id: 'regular', label: 'Regular keys' },
  { id: 'uncensored', label: 'Uncensored keys' },
  { id: 'scrapers', label: 'Web scrapers' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'secrets', label: 'Secrets' },
  { id: 'ssh', label: 'SSH' },
];

/** The filing categories the Add/Edit form offers. All keys is not a filing, and Tokens is the
    app's own classification of a credential (a key cannot be filed into the Tokens page by hand). */
export const FILEABLE_CATEGORIES = VAULT_TABS.filter(t => !['all', 'tokens'].includes(t.id));

// A category set by hand on the key. The same ids are validated in src/core/vault.js before
// anything is stored; anything else on disk falls through to the heuristics below.
const EXPLICIT = new Set(FILEABLE_CATEGORIES.map(t => t.id));

const CATEGORY_IDS = VAULT_TABS.map(t => t.id).filter(id => id !== 'all');

// Providers whose keys exist to search/scrape the web rather than to run models.
const SCRAPER_PROVIDERS = new Set(['tavily', 'brave', 'exa', 'firecrawl', 'linkup']);
// Word-ish matches: separators are anything but a letter/digit, so "deploy_SECRET" and
// "ssh-box" match, while "secretary", "example" and "mysshkey" do not.
const SSH_RE = /(?:^|[^a-z0-9])ssh(?:[^a-z0-9]|$)/i;
const SECRET_RE = /(?:^|[^a-z0-9])(?:secrets?|passwords?|passwd|credentials?)(?:[^a-z0-9]|$)/i;
const SCRAPER_NAME_RE = /scrap|tavily|firecrawl|linkup|serpapi|bright\s?data/i;
const EXA_RE = /(?:^|[^a-z0-9])exa(?:[^a-z0-9]|$)/i;

const tagSet = (key) => new Set((key?.tags || []).map(t => String(t).trim().toLowerCase()));
const hasTag = (tags, ...words) => words.some(w => tags.has(w));

/**
 * The one category tab for a stored key. `providerCategory` is the provider catalog's
 * category for the key's provider (e.g. "search"), or '' when unknown.
 */
export function vaultCategory(key, providerCategory = '') {
  if (!key) return 'regular';
  if (EXPLICIT.has(key.category)) return key.category;   // filed by hand in the Add/Edit form
  const tags = tagSet(key);
  if (hasTag(tags, 'ssh')) return 'ssh';
  if (hasTag(tags, 'scraper', 'scrapers', 'scraping')) return 'scrapers';
  if (hasTag(tags, 'secret', 'secrets')) return 'secrets';
  if (hasTag(tags, 'token', 'tokens')) return 'tokens';

  const name = String(key.name || '');
  const purpose = String(key.purpose || '');
  if (SSH_RE.test(name) || SSH_RE.test(purpose)) return 'ssh';
  if (isUncensored(key)) return 'uncensored';
  if (key.token) return 'tokens';
  if (SCRAPER_PROVIDERS.has(key.provider) || providerCategory === 'search'
    || SCRAPER_NAME_RE.test(name) || EXA_RE.test(name)) return 'scrapers';
  if (SECRET_RE.test(name) || SECRET_RE.test(purpose)) return 'secrets';
  return 'regular';
}

/** Category counts for a list of keys: `all` is the total, the rest partition it. */
export function vaultCategoryCounts(keys, providerCategoryOf = () => '') {
  const counts = { all: keys.length };
  for (const id of CATEGORY_IDS) counts[id] = 0;
  for (const k of keys) counts[vaultCategory(k, providerCategoryOf(k))]++;
  return counts;
}
