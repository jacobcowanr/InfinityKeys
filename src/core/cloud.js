// Cloud / storage credentials: one entry keeps related fields together (access key ID, secret,
// endpoint, bucket, region, account ID, API token). Stored encrypted in the vault next to API keys,
// never part of the LLM fallback chain. Secret fields only leave the main process via the clipboard
// (app) or get_cloud_credential (MCP, under the raw-secret access rules).
import crypto from 'node:crypto';

export const CLOUD_PROVIDERS = [
  { id: 'cloudflare-r2', name: 'Cloudflare R2', endpoint: 'https://{accountId}.r2.cloudflarestorage.com', defaultRegion: 'auto', consoleUrl: 'https://dash.cloudflare.com/?to=/:account/r2/api-tokens' },
  { id: 'cloudflare-api', name: 'Cloudflare API token / account', endpoint: 'https://api.cloudflare.com/client/v4', consoleUrl: 'https://dash.cloudflare.com/profile/api-tokens' },
  { id: 'aws-s3', name: 'AWS S3', endpoint: 'https://s3.{region}.amazonaws.com', defaultRegion: 'us-east-1', consoleUrl: 'https://console.aws.amazon.com/iam/home#/security_credentials' },
  { id: 'backblaze-b2', name: 'Backblaze B2', endpoint: 'https://s3.{region}.backblazeb2.com', defaultRegion: 'us-west-004', consoleUrl: 'https://secure.backblaze.com/app_keys.htm' },
  { id: 'do-spaces', name: 'DigitalOcean Spaces', endpoint: 'https://{region}.digitaloceanspaces.com', defaultRegion: 'nyc3', consoleUrl: 'https://cloud.digitalocean.com/account/api/spaces' },
  { id: 'wasabi', name: 'Wasabi', endpoint: 'https://s3.{region}.wasabisys.com', defaultRegion: 'us-east-1', consoleUrl: 'https://console.wasabisys.com/access_keys' },
  { id: 's3-compatible', name: 'Generic S3-compatible', endpoint: '', defaultRegion: 'us-east-1', consoleUrl: '' }
];

export const CLOUD_FIELDS = [
  { id: 'accessKeyId', label: 'Access key ID', secret: false, partial: true },
  { id: 'secretAccessKey', label: 'Secret access key', secret: true },
  { id: 'endpoint', label: 'Endpoint URL', secret: false },
  { id: 'bucket', label: 'Bucket', secret: false },
  { id: 'region', label: 'Region', secret: false },
  { id: 'accountId', label: 'Account ID', secret: false },
  { id: 'apiToken', label: 'API token', secret: true }
];
const FIELD_IDS = CLOUD_FIELDS.map(f => f.id);

export const cloudProvider = (id) => CLOUD_PROVIDERS.find(p => p.id === id) || CLOUD_PROVIDERS.find(p => p.id === 's3-compatible');

/** Endpoint autofill from provider + account ID / region, e.g. https://<accountid>.r2.cloudflarestorage.com */
export function endpointFor(providerId, { accountId = '', region = '' } = {}) {
  const p = cloudProvider(providerId);
  if (!p.endpoint) return '';
  const r = region || p.defaultRegion || '';
  if (p.endpoint.includes('{accountId}') && !accountId) return '';
  if (p.endpoint.includes('{region}') && !r) return '';
  return p.endpoint.replace('{accountId}', String(accountId).trim()).replace('{region}', r.trim());
}

function maskField(f, v) {
  if (!v) return '';
  if (f.secret) return v.length > 8 ? `••••••••${v.slice(-4)}` : '••••';
  if (f.partial) return v.length > 8 ? `${v.slice(0, 4)}…${v.slice(-4)}` : '••••';
  return v;
}

/** Clean a user/importer-supplied credential. */
export function normalizeCredential(input = {}, prev = null) {
  const fields = { ...(prev?.fields || {}) };
  for (const id of FIELD_IDS) if (input.fields?.[id] !== undefined) fields[id] = String(input.fields[id] ?? '').trim();
  const provider = CLOUD_PROVIDERS.some(p => p.id === input.provider) ? input.provider : prev?.provider || 's3-compatible';
  if (!fields.endpoint) fields.endpoint = endpointFor(provider, fields);
  if (!fields.region && cloudProvider(provider).defaultRegion && provider !== 's3-compatible') fields.region = cloudProvider(provider).defaultRegion;
  if (fields.endpoint && !/^https:\/\//i.test(fields.endpoint) && !/^http:\/\/(localhost|127\.|10\.|192\.168\.)/i.test(fields.endpoint)) throw new Error('Endpoint must be an https:// URL');
  for (const id of FIELD_IDS) if (typeof fields[id] === 'string' && /[\r\n\0]/.test(fields[id])) throw new Error('Credential fields must be single lines.');
  if (!fields.accessKeyId && !fields.secretAccessKey && !fields.apiToken) throw new Error('Add at least an access key ID and secret, or an API token');
  const name = String(input.name ?? prev?.name ?? '').trim() || `${cloudProvider(provider).name}${fields.bucket ? ` · ${fields.bucket}` : ''}`;
  return { provider, name: name.slice(0, 100), fields, notes: String(input.notes ?? prev?.notes ?? '').slice(0, 2000) };
}

export function newCredential(input) {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), ...normalizeCredential(input), createdAt: now, updatedAt: now };
}

/** Safe view for the renderer / MCP list: secret fields masked, flags for which fields are set. */
export function publicCredential(c) {
  const fields = {}; const has = {};
  for (const f of CLOUD_FIELDS) { fields[f.id] = maskField(f, c.fields?.[f.id] || ''); has[f.id] = !!c.fields?.[f.id]; }
  return { id: c.id, name: c.name, provider: c.provider, providerName: cloudProvider(c.provider).name, fields, has, notes: c.notes || '',
    createdAt: c.createdAt, updatedAt: c.updatedAt, consoleUrl: cloudProvider(c.provider).consoleUrl };
}

/** One POSIX single-quoted shell word ('' for an empty value). */
export const shQuote = (value) => `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
/** One single-line INI value; newlines/NUL cannot start another setting. */
const iniValue = (value) => String(value ?? '').replace(/[\r\n\0]+/g, ' ').trim();

/** Copy-ready snippets. Pass a masked credential for display, the real one for the clipboard. */
export function cloudSnippets(c) {
  const f = c.fields || {}, q = shQuote;
  const out = [];
  if (f.accessKeyId || f.secretAccessKey) {
    out.push({ id: 'env', label: 'Environment variables', text: [
      `export AWS_ACCESS_KEY_ID=${q(f.accessKeyId || '')}`, `export AWS_SECRET_ACCESS_KEY=${q(f.secretAccessKey || '')}`,
      f.endpoint && `export AWS_ENDPOINT_URL=${q(f.endpoint)}`, `export AWS_REGION=${q(f.region || 'auto')}`, f.bucket && `export S3_BUCKET=${q(f.bucket)}`
    ].filter(Boolean).join('\n') });
    out.push({ id: 'awscli', label: 'AWS CLI', text: [
      `aws configure set aws_access_key_id ${q(f.accessKeyId || '')} --profile ${q(profileName(c))}`,
      `aws configure set aws_secret_access_key ${q(f.secretAccessKey || '')} --profile ${q(profileName(c))}`,
      `aws configure set region ${q(f.region || 'auto')} --profile ${q(profileName(c))}`,
      f.endpoint && `aws configure set endpoint_url ${q(f.endpoint)} --profile ${q(profileName(c))}`,
      `aws s3 ls ${f.bucket ? q(`s3://${f.bucket}`) : ''} --profile ${q(profileName(c))}`.trim()
    ].filter(Boolean).join('\n') });
    const rcProvider = { 'cloudflare-r2': 'Cloudflare', 'aws-s3': 'AWS', 'do-spaces': 'DigitalOcean', wasabi: 'Wasabi', 'backblaze-b2': 'Other' }[c.provider] || 'Other';
    out.push({ id: 'rclone', label: 'rclone (~/.config/rclone/rclone.conf)', text: [
      `[${profileName(c)}]`, 'type = s3', `provider = ${iniValue(rcProvider)}`, `access_key_id = ${iniValue(f.accessKeyId)}`, `secret_access_key = ${iniValue(f.secretAccessKey)}`,
      f.endpoint && `endpoint = ${iniValue(f.endpoint)}`, `region = ${iniValue(f.region || 'auto')}`, c.provider === 'cloudflare-r2' && 'acl = private'
    ].filter(Boolean).join('\n') });
  }
  if (f.apiToken) {
    out.push({ id: 'cfapi', label: 'Cloudflare API (wrangler / curl)', text: [
      `export CLOUDFLARE_API_TOKEN=${q(f.apiToken)}`, f.accountId && `export CLOUDFLARE_ACCOUNT_ID=${q(f.accountId)}`, '',
      'curl https://api.cloudflare.com/client/v4/user/tokens/verify -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN"'
    ].filter(x => x !== false && x != null).join('\n') });
  }
  return out;
}
const profileName = (c) => String(c.name || c.provider).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'storage';

/** Masked copy of a credential whose snippets are safe to render. */
export function maskedForSnippets(c) {
  const fields = {};
  for (const f of CLOUD_FIELDS) fields[f.id] = f.secret || f.partial ? maskField(f, c.fields?.[f.id] || '') : c.fields?.[f.id] || '';
  return { ...c, fields };
}

// ---- importer grouping ---------------------------------------------------
// R2's S3 keys are their own credential: a general CLOUDFLARE_API_TOKEN in the same file must not be folded into it.
const FAMILIES = [
  ['cloudflare-r2', /(^|_)R2(_|$)/],
  ['cloudflare', /CLOUDFLARE|(^|_)CF_/],
  ['backblaze-b2', /(^|_)B2_|BACKBLAZE/],
  ['do-spaces', /SPACES|(^|_)DO_/],
  ['wasabi', /WASABI/],
  ['aws-s3', /^AWS_/],
  ['s3-compatible', /(^|_)S3_|(^|_)MINIO_/]
];
function fieldFor(name, family) {
  const n = name.toUpperCase();
  if (/SECRET_ACCESS_KEY$|SECRET_KEY$|_SECRET$|^B2_APPLICATION_KEY$|APPLICATION_KEY$/.test(n) && !/KEY_ID$/.test(n)) return 'secretAccessKey';
  if (/ACCESS_KEY_ID$|ACCESS_KEY$|KEY_ID$|APPLICATION_KEY_ID$|_ACCESS_ID$/.test(n)) return 'accessKeyId';
  if (/BUCKET(_NAME)?$/.test(n)) return 'bucket';
  if (/(DEFAULT_)?REGION$/.test(n)) return 'region';
  if (/ENDPOINT(_URL)?(_S3)?$|S3_URL$/.test(n)) return 'endpoint';
  if (/ACCOUNT_ID$/.test(n)) return 'accountId';
  if ((family === 'cloudflare' || family === 'cloudflare-r2') && /(API_)?TOKEN$|API_KEY$/.test(n)) return 'apiToken';
  return null;
}

/**
 * Find cloud/storage variables in text (NAME=value, export NAME=value, NAME: value) and group them per provider family.
 * Returns [{ provider, fields, sources: { field: { name, line } }, values: [raw secret values] }].
 */
export function groupCloudVars(text = '', filename = 'pasted text') {
  const groups = new Map();
  String(text).split(/\r?\n/).forEach((raw, i) => {
    let m = raw.trim().replace(/^(#|\/\/)\s*/, '').match(/^(?:export\s+|set\s+|\$env:)?["']?([A-Za-z_][A-Za-z0-9_]*)["']?\s*(?:=|:=|:)(.*)$/);
    // The end of the value is cut off in steps: one pattern for all of it takes minutes on a line with a very long gap.
    if (m) m[2] = m[2].trim().replace(/[,;]$/, '').trimEnd().replace(/^["'`]/, '').replace(/["'`]$/, '');
    // Table rows (CSV/TSV arrive tab-separated): the first cell names the field, either as a variable
    // (CLOUDFLARE_R2_ACCESS_KEY_ID) or in words ("Cloudflare R2 access key ID"); the next filled cell is its value.
    if (raw.includes('\t')) {
      const [label, ...rest] = raw.split('\t').map(c => c.trim());
      const value = rest.find(Boolean);
      const name = label.length <= 60 ? label.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') : '';
      m = name && value ? [raw, name, value] : null;
    }
    if (!m || !m[2]) return;
    const name = m[1]; const value = m[2].trim();
    const family = FAMILIES.find(([, re]) => re.test(name.toUpperCase()))?.[0];
    if (!family) return;
    const field = fieldFor(name, family);
    if (!field || !value || /^(your|<|xxx|changeme)/i.test(value)) return;
    const g = groups.get(family) || { family, fields: {}, sources: {}, values: [] };
    if (g.fields[field]) return;   // first one wins
    g.fields[field] = value; g.sources[field] = { name, file: filename, line: i + 1 }; g.values.push(value);
    groups.set(family, g);
  });
  // Loose S3_BUCKET / S3_ENDPOINT / S3_REGION lines with no keys of their own belong to the AWS
  // (or the only other) credential in the same text.
  const loose = groups.get('s3-compatible');
  if (loose && !(loose.fields.accessKeyId && loose.fields.secretAccessKey)) {
    const others = [...groups.values()].filter(g => g !== loose && g.fields.accessKeyId && g.fields.secretAccessKey);
    const target = groups.get('aws-s3')?.fields.accessKeyId ? groups.get('aws-s3') : others.length === 1 ? others[0] : null;
    if (target) {
      for (const [f, v] of Object.entries(loose.fields)) if (!target.fields[f]) { target.fields[f] = v; target.sources[f] = loose.sources[f]; target.values.push(v); }
      groups.delete('s3-compatible');
    }
  }
  // A Cloudflare account ID recorded once (CLOUDFLARE_ACCOUNT_ID) also completes the R2 credential's endpoint.
  const r2 = groups.get('cloudflare-r2'), cf = groups.get('cloudflare');
  if (r2 && cf?.fields.accountId && !r2.fields.accountId) { r2.fields.accountId = cf.fields.accountId; r2.sources.accountId = cf.sources.accountId; }
  const out = [];
  for (const g of groups.values()) {
    const hasPair = g.fields.accessKeyId && g.fields.secretAccessKey;
    if (!hasPair && !g.fields.apiToken) continue;   // a bucket name alone is not a credential
    const provider = g.family === 'cloudflare' || g.family === 'cloudflare-r2' ? (hasPair ? 'cloudflare-r2' : 'cloudflare-api') : g.family;
    if (!g.fields.endpoint) g.fields.endpoint = endpointFor(provider, g.fields);
    // Cloudflare: the account ID is also the first label of an R2 endpoint.
    if (provider === 'cloudflare-r2' && !g.fields.accountId) { const em = g.fields.endpoint.match(/^https:\/\/([0-9a-f]{32})\.r2\./i); if (em) g.fields.accountId = em[1]; }
    out.push({ provider, fields: g.fields, sources: g.sources, values: g.values });
  }
  return out;
}
