// Finds API keys in uploaded files (.env, JSON, YAML, CSV, shell, notes…),
// identifies the provider, and repairs common formatting mistakes.
import { loadProviders, detectProvider } from './providers.js';
import { maskSecret } from './vault.js';
import { groupCloudVars, cloudProvider, CLOUD_FIELDS, publicCredential } from './cloud.js';
import { OAUTH_PROVIDERS, oauthProvider } from './oauth.js';
import { classifyToken } from '../renderer/token-kind.js';

// Env-var name fragments that point to a provider.
const NAME_HINTS = [
  ['openwhispr', /(?:^|[^A-Z0-9])OPEN[ _-]?WHISPR(?:[^A-Z0-9]|$)/],
  ['typesafe', /(?:^|[^A-Z0-9])TYPE[ _-]?SAFE(?:[^A-Z0-9]|$)/], ['anthropic', /ANTHROPIC|CLAUDE/], ['openrouter', /OPENROUTER/], ['openai', /OPENAI/], ['groq', /GROQ/],
  ['google', /GEMINI|GOOGLE|GOOGLEAI|^AI_STUDIO/], ['mistral', /MISTRAL/], ['cerebras', /CEREBRAS/], ['cohere', /COHERE/],
  ['huggingface', /HUGGING|(^|_)HF(_|$)/], ['github', /GITHUB|(^|_)GH_/], ['nvidia', /NVIDIA|NIM_/], ['tavily', /TAVILY/],
  ['brave', /BRAVE/], ['exa', /(^|_)EXA(_|$)/], ['firecrawl', /FIRECRAWL/], ['linkup', /LINKUP/], ['stripe', /STRIPE/],
  ['replicate', /REPLICATE/], ['xai', /(^|_)XAI|GROK/], ['deepseek', /DEEPSEEK/], ['together', /TOGETHER/],
  ['fireworks', /FIREWORKS/], ['cloudflare', /WORKERS?[ _-]?AI|(CLOUDFLARE|(^|_)CF)[ _-]?AI(?![A-Z])/], ['cloudflare-api', /CLOUDFLARE|(^|_)CF_/], ['zhipu', /ZHIPU|(^|_)ZAI|GLM/], ['ollama', /OLLAMA/], ['llm7', /LLM7/],
  ['runpod', /RUN[ _-]?POD/], ['vast', /(^|_)VAST(_|[ .]?AI|$)/], ['akashml', /AKASH_?ML/], ['akash', /AKASH/], ['salad', /(^|_)SALAD(_|CLOUD|$)/],
  ['thundercompute', /THUNDER[ _-]?COMPUTE|(^|_)TNR_/], ['hyperstack', /HYPERSTACK/], ['jarvislabs', /JARVIS[ _-]?LABS/], ['deepinfra', /DEEPINFRA/],
  ['coreweave', /COREWEAVE|(^|_)WANDB_/], ['primeintellect', /PRIME[ _-]?INTELLECT/], ['crusoe', /CRUSOE/]
];

// Exact shapes we are confident about; anything else only gets generic checks.
const SHAPES = [
  { prefix: 'AIza', re: /^AIza[0-9A-Za-z_-]{35}$/, hint: 'Google API keys are exactly 39 characters' },
  { prefix: 'ghp_', re: /^ghp_[A-Za-z0-9]{36}$/, hint: 'GitHub classic tokens are ghp_ + 36 characters' }
];

const SECRET_NAME = /(api[_-]?key|apikey|token|secret|(^|_)pat($|_)|access[_-]?key|credential|auth[_-]?key|(^|_)key$)/i;
// Whole name segments only (split on _ - . and camelCase), so HOSTINGER_API_TOKEN, MODELGO_API_KEY, PORTKEY_API_KEY
// and SUPABASE_SERVICE_ROLE_KEY are keys, while HOST_KEY, MODEL_NAME, BASE_URL and baseUrl are not. Fields that describe a
// key rather than hold it (GITHUB_TOKEN_LABEL, API_KEY_NAME, TOKEN_SCOPES, TOKEN_EXPIRY…) are not keys either.
const NOT_SECRET_SEGMENT = /(?:^|[^a-z0-9])((base|api|token)?ur[li]s?|host(name)?s?|endpoints?|(api)?base|models?|regions?|org|project|user(name)?|e-?mail|ports?|path|version|timeout|labels?|names?|desc(ription)?s?|notes?|comments?|titles?|types?|kinds?|scopes?|expir(y|es|ation)|expires[_-]?at|created(_at)?|updated(_at)?)(?:[^a-z0-9]|$)/i;
const splitCamel = name => String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2');
const NOT_SECRET_NAME = { test: name => /_id$|^id$|client[_-]?(id|secret)/i.test(name) || NOT_SECRET_SEGMENT.test(splitCamel(name)) };
// The "describes a key" subset of NOT_SECRET_SEGMENT, for camelCase labels in plain text (apiKeyLabel, tokenScopes…).
// Host/model/url words are left out on purpose: in a label they only count as whole words ("ModelGo" is a name).
const DESCRIBES_KEY_SEGMENT = /(?:^|[^a-z0-9])(labels?|names?|desc(ription)?s?|notes?|comments?|titles?|types?|kinds?|scopes?|expir(y|es|ation)|expires[_-]?at|created(_at)?|updated(_at)?)(?:[^a-z0-9]|$)/i;
const isCamelDescriptor = label => /^[A-Za-z][A-Za-z0-9]*$/.test(label) && DESCRIBES_KEY_SEGMENT.test(splitCamel(label));
// Tokens (OAuth access/refresh tokens, bot tokens) are not API keys: they go to the Tokens section, never the chain. See renderer/token-kind.js.
const PLACEHOLDER = /^(your|insert|enter|replace|paste|add)[-_ ]|(_|-)?here$|^x{4,}$|^<.*>$|^\.{3}|changeme|example|dummy|placeholder|^sk-\.{3}|\*{3,}|•|…|^null$|^none$|^undefined$|^todo$/i;

// Prefixes used only to FIND secrets (and repair them), never to name a provider: many unrelated
// providers hand out bare "sk-" keys, so a bare "sk-" must not make a key "OpenAI".
const FIND_ONLY_PREFIXES = ['sk-'];

function allPrefixes() {
  return [...new Set([...loadProviders().providers.flatMap(p => p.keyPrefixes || []), ...FIND_ONLY_PREFIXES])].sort((a, b) => b.length - a.length);
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const canon = s => s.toLowerCase().replace(/_/g, '-');

/** Repairs a single pasted/extracted value. Returns { value, fixes, warnings, placeholder, varName }. */
export function normalizeSecret(raw) {
  const fixes = [];
  let v = String(raw ?? '');
  let varName = '';   // the NAME of a pasted "NAME=value" line, so the caller can use it as the key's name
  const step = (re, rep, label) => { const n = v.replace(re, rep); if (n !== v) { v = n; if (!fixes.includes(label)) fixes.push(label); } };

  step(/[​-‍⁠﻿­]/g, '', 'removed invisible characters');
  step(/ /g, ' ', 'removed invisible characters');
  step(/[‐-―−]/g, '-', 'replaced fancy dashes with -');
  // (?<!…) lets a run at the end match from its first character only, so a long run in the middle costs nothing.
  step(/^\s+|(?<!\s)\s+$/g, '', 'trimmed whitespace');
  step(/^(export|set)\s+/i, '', 'removed variable name');
  step(/^\$env:/i, '', 'removed variable name');
  // "NAME=value": only when NAME looks like a real variable (has _ or is ALL CAPS).
  const assign = v.match(/^([A-Za-z_][A-Za-z0-9_.-]*)\s*(=|:=|:)\s*(?!=)(\S{8,}.*)$/s);
  if (assign && (assign[1].includes('_') || assign[1] === assign[1].toUpperCase()) && /[A-Za-z]/.test(assign[1])
      && !/^(https?|sk|gsk|csk|xai|hf|ghp|github_pat|nvapi|tvly|fc|r8|fw)$/i.test(assign[1])) {
    v = assign[3]; fixes.push('removed variable name'); varName = assign[1];
  }
  const looksPlaceholder = PLACEHOLDER.test(v);
  step(/^(authorization|x-api-key|api-key|x-goog-api-key)\s*:\s*/i, '', 'removed header name');
  step(/^(bearer|token|basic)\s+/i, '', 'removed "Bearer" prefix');
  for (let i = 0; i < 3; i++) {
    step(/(?<![,;])[,;]+$/, '', 'removed trailing punctuation');
    step(/^["'`“”‘’«»]+|(?<!["'`“”‘’«»])["'`“”‘’«»]+$/g, '', 'removed quotes');
    step(/^[<([{](.*)[>)\]}]$/s, '$1', 'removed brackets');
  }
  step(/\s+/g, '', 'joined line breaks / removed spaces');
  step(/(?<![.,;:)\]}>])[.,;:)\]}>]+$/, '', 'removed trailing punctuation');

  // Prefix repair: wrong case, - vs _, or a doubled prefix (e.g. "GSK-…" → "gsk_…").
  const prefixes = allPrefixes();
  if (!prefixes.some(p => v.startsWith(p))) {
    for (const p of prefixes.filter(p => p.length >= 4)) {
      const head = v.slice(0, p.length);
      if (canon(head) === canon(p) && v.length > p.length + 8) {
        fixes.push(`fixed prefix "${head}" → "${p}"`);
        v = p + v.slice(p.length);
        break;
      }
    }
  }
  for (const p of prefixes.filter(p => p.length >= 3)) {
    if (v.startsWith(p + p)) { v = v.slice(p.length); fixes.push(`removed doubled "${p}" prefix`); break; }
  }

  const warnings = [];
  const placeholder = !v || looksPlaceholder || PLACEHOLDER.test(v) || prefixes.includes(v);
  if (placeholder) warnings.push('Looks like a placeholder, not a real key');
  else {
    if (v.length < 16) warnings.push('Very short: the key may be truncated');
    if (/[^A-Za-z0-9_\-.:+/=~]/.test(v)) warnings.push('Contains unusual characters');
    for (const s of SHAPES) if (v.startsWith(s.prefix) && !s.re.test(v)) warnings.push(`${s.hint}; this one is ${v.length}`);
  }
  return { value: v, fixes, warnings, placeholder, varName };
}

function providerFromName(name = '') {
  const up = name.toUpperCase();
  return NAME_HINTS.find(([, re]) => re.test(up))?.[0] || null;
}

// Table headers / free-text labels that name a secret. Passwords are deliberately NOT included:
// a password-manager export must never turn site passwords into "API keys".
const HEADER_SECRET = /api.?key|apikey|token|secret|credential|access.?key|private.?key|^key$/i;
const LABEL_SECRET = /api.?key|apikey|token|secret|credential|access.?key|\bkey\b|\bpat\b/i;
// Link/host/model words count only as whole words ("Hostinger", "ModelGo", "Nous Portal" are names); "pass…" and
// "e-mail" still match anywhere, so password-manager columns stay out. "Token label:", "API key name:" describe a key.
const LABEL_NOT_SECRET = /(?:^|[^a-z0-9])((base|api|token)?ur[li]s?|host(name)?s?|endpoints?|models?|regions?|user ?names?|ports?|labels?|names?|descriptions?|notes?|comments?|titles?|types?|scopes?|expir(y|es|ation))(?:[^a-z0-9]|$)|e-?mail|pass(word|phrase)?|\bid\b|org(anization)? id|project id|(^|[^a-z0-9])(ids?|number|project)([^a-z0-9]|$)/i;
// Things that look like a value but are links or identifiers: a path or domain fragment, or a Google OAuth client id.
const NOT_A_KEY_VALUE = /^\/|^[\w.-]+\.(com|org|net|io|ai|dev|app|co|us|uk)(\/|$)|\.apps\.googleusercontent\.com$/i;
const LONG_TOKEN = /^\S{16,}$/;
const ENV_NAME = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/;
// A model name under a key (gpt-4o, claude-3-opus…) is not the rest of that key.
const MODEL_NAME = /^(gpt|o\d|chatgpt|claude|gemini|gemma|llama|mistral|mixtral|codestral|qwen|deepseek|grok|command|phi|kimi|glm|sonar)[-_\d][a-z0-9._:-]*$/;
const OCR_WARNING = 'Read by OCR: double-check look-alike characters (0/O, 1/l/I, 5/S). The health check will confirm it.';

/** Lines → scan entries. Tab-separated tables are rewritten as "label header: value" lines. */
function toEntries(lines) {
  const entries = [];
  for (let i = 0; i < lines.length;) {
    if (!lines[i].includes('\t')) { entries.push({ text: lines[i], lineNo: i + 1, table: false }); i++; continue; }
    let j = i; while (j < lines.length && lines[j].includes('\t')) j++;
    const rows = lines.slice(i, j).map(l => l.split('\t').map(s => s.trim()));
    const header = rows[0];
    // A first row that holds a key is data, not a header.
    const headed = !header.some(c => LONG_TOKEN.test(c) && /\d/.test(c) && !ENV_NAME.test(c));
    const secretCols = !headed ? [] : header.map((c, ci) => (c.length < 40 && HEADER_SECRET.test(c) && !LABEL_NOT_SECRET.test(c) ? ci : -1)).filter(ci => ci >= 0);
    rows.forEach((row, r) => {
      const lineNo = i + r + 1;
      if (secretCols.length && r === 0) return;               // header row
      const others = row.filter((c, ci) => !secretCols.includes(ci) && c);
      if (others.length) entries.push({ text: others.join(' '), lineNo, table: true });   // still scanned for known key formats
      if (secretCols.length) {
        for (const ci of secretCols) if (row[ci]) {
          const label = others.find(c => !LONG_TOKEN.test(c)) || '';
          entries.push({ text: `${label} ${header[ci]}: ${row[ci]}`.trim(), lineNo, table: true });
        }
      } else if (row.length >= 2 && row[0] && (ENV_NAME.test(row[0]) || !LONG_TOKEN.test(row[0]))) {
        for (const c of row.slice(1)) if (LONG_TOKEN.test(c)) entries.push({ text: `${row[0]}: ${c}`, lineNo, table: true });
      }
    });
    i = j;
  }
  return entries;
}

function walkJson(node, path, out, left = { n: 20_000 }) {
  if (left.n-- <= 0) return;
  if (typeof node === 'string') out.push({ name: path[path.length - 1] || '', value: node, path: path.join('.') });
  else if (Array.isArray(node)) node.forEach((x, i) => walkJson(x, [...path, String(i)], out, left));
  else if (node && typeof node === 'object') for (const [k, x] of Object.entries(node)) walkJson(x, [...path, k], out, left);
}

/** Scan one file's text. Returns raw candidates (with secrets). */
export function extractFromText(text, filename = 'pasted text', { ocr = false, kind = 'text' } = {}) {
  if (text.includes('\u0000')) return [];
  const prefixes = allPrefixes();
  const prefixRe = new RegExp(`(?<![A-Za-z0-9_-])(${prefixes.map(esc).join('|')})[A-Za-z0-9_\\-]{8,}`, 'gi');
  const found = [];
  const add = (rawValue, nameHint, line, commented) => {
    const n = normalizeSecret(rawValue);
    if (!n.value) return;
    let provider = detectProvider(n.value);
    const confidence = provider ? 'high' : 'medium';
    provider = provider || providerFromName(nameHint) || 'custom';
    // A Workers AI token has the same prefix as any Cloudflare token: only its name tells them apart.
    if (provider === 'cloudflare-api' && !/^cfk_/.test(n.value) && providerFromName(nameHint) === 'cloudflare') provider = 'cloudflare';
    if (commented) n.warnings.push('Was commented out in the file');
    if (ocr) n.warnings.unshift(OCR_WARNING);
    const tok = classifyToken(nameHint, n.value, { providerKnown: !!detectProvider(n.value) });
    found.push({ value: n.value, original: String(rawValue).trim().slice(0, 200), provider, confidence, nameHint: nameHint || '', providerInferred: true, ...(tok ? { oauth: true, oauthField: tok.field, tokenProvider: tok.provider } : {}),
      fixes: n.fixes, warnings: n.warnings, placeholder: n.placeholder, source: { file: filename, line, kind } });
  };

  // JSON documents
  const trimmed = text.trim();
  if (/\.json$/i.test(filename) || /^[[{]/.test(trimmed)) {
    try {
      const items = []; walkJson(JSON.parse(trimmed), [], items);
      for (const it of items) {
        const hasPrefix = prefixRe.test(it.value); prefixRe.lastIndex = 0;
        if (hasPrefix || (SECRET_NAME.test(it.name) && !NOT_SECRET_NAME.test(it.name) && it.value.trim().length >= 8)) add(it.value, it.name, it.path, false);
      }
      return dedupe(found);
    } catch { /* not JSON: fall through to line scanning */ }
  }

  const entries = toEntries(text.split(/\r?\n/));
  const consumed = new Set();
  // A wrapped key's remainder: a bare token with a digit in it (so ordinary words like "Groq" never get glued on).
  const isContinuation = s => /^[A-Za-z0-9_\-+/]{4,}=*["'”]?[,;]?$/.test(s.trim()) && /\d/.test(s) && !/^[A-Z_]+$/.test(s.trim())
    && !startsKey.test(s.trim()) && !MODEL_NAME.test(s.trim());
  const startsKey = new RegExp(`^(?:${prefixes.map(esc).join('|')})[A-Za-z0-9_\\-]{8,}`, 'i');
  const isWhole = s => SHAPES.some(x => x.re.test(s.match(/[A-Za-z0-9_-]*$/)[0]));   // a key of a fixed length that is all there
  entries.forEach(({ text: rawLine, lineNo, table }, idx) => {
    if (consumed.has(idx)) return;
    const commented = /^\s*(#|\/\/|;|--|REM\s)/i.test(rawLine);
    let line = rawLine.trim().replace(/^(#|\/\/|;|--|REM\s)\s*/i, '');
    // A key wrapped onto following line(s): the line ends in key characters and the next line is a bare fragment.
    const pieces = [line]; let j = idx + 1;
    const mayWrap = !table && (prefixRe.test(line) || /=|:/.test(line)) && !isWhole(line); prefixRe.lastIndex = 0;
    while (mayWrap && pieces.length < 32 && j < entries.length && !entries[j].table && entries[j].lineNo === lineNo + (j - idx) && /[A-Za-z0-9_\-]$/.test(pieces.at(-1)) && isContinuation(entries[j].text)) {
      pieces.push(entries[j].text.trim()); consumed.add(j); j++;
    }
    line = pieces.join('\n');
    const covered = [];
    const m = line.match(/^\s*(?:export\s+|set\s+|\$env:)?["']?([A-Za-z_][A-Za-z0-9_.\-]*)["']?\s*(?:=|:=|:)\s*(.+)$/is);
    if (m) {
      const [, name, value] = m;
      const hasPrefix = prefixRe.test(value); prefixRe.lastIndex = 0;
      if (hasPrefix || (SECRET_NAME.test(name) && !NOT_SECRET_NAME.test(name) && value.replace(/["'\s,;]/g, '').length >= 8)) {
        add(value, name, lineNo, commented); covered.push(normalizeSecret(value).value.toLowerCase());
      }
    }
    // Free-text labels: "Mistral API key: abc…", "OpenAI token → …", "Gemini = …", table rows.
    // A NAME=value line with an environment-variable-style name (underscores or ALL-CAPS) has already been judged by the
    // name rules above (PROJECT_ID, BASE_URL, CLIENT_ID… are refused there); it does not get a second chance as a "label".
    const envStyle = !!m && /_|^[A-Z0-9.\-]+$/.test(m[1]);
    if (!covered.length && !envStyle) {
      const lm = line.replace(/\n/g, '').match(/^\s*(?:[-*•]\s*)?(.{2,60}?)\s*(?::|=>|->|→|=)\s*["'`“]?(\S{12,}?)["'`”]?[,;.]?\s*$/);
      if (lm && !/:\/\//.test(lm[2]) && !NOT_A_KEY_VALUE.test(lm[2]) && !/https?$/i.test(lm[1].trim()) && !LABEL_NOT_SECRET.test(lm[1]) && !isCamelDescriptor(lm[1].trim()) && (LABEL_SECRET.test(lm[1]) || providerFromName(lm[1]))) {
        add(lm[2], lm[1].trim(), lineNo, commented); covered.push(normalizeSecret(lm[2]).value.toLowerCase());
      }
    }
    for (const hit of line.replace(/\n/g, '').matchAll(prefixRe)) {
      const v = normalizeSecret(hit[0]).value.toLowerCase();
      if (!covered.some(c => c.includes(v) || v.includes(c))) add(hit[0], m?.[1] || '', lineNo, commented);
    }
  });
  return dedupe(found);
}

function dedupe(list) {
  const seen = new Map();
  for (const c of list) {
    const prev = seen.get(c.value);
    if (!prev || (c.confidence === 'high' && prev.confidence !== 'high')) seen.set(c.value, c);
  }
  return [...seen.values()];
}

/** Scan many files and annotate against the vault. Candidates carry secrets; only masked views leave the main process.
 * Cloud / storage variables (AWS_*, CLOUDFLARE_R2_*, bucket, endpoint, region, account ID…) are grouped into one
 * { kind: 'cloud' } candidate per credential instead of being split into separate keys or dropped. */
export function scanFiles(files, vault) {
  const providers = loadProviders().providers;
  const data = vault.read();
  const existing = new Map(data.keys.map(k => [k.secret, k.name]));
  const existingCloud = new Map((data.credentials || []).map(c => [c.fields?.secretAccessKey || c.fields?.apiToken, c.name]));
  const all = [];
  for (const f of files) {
    if (!f || typeof f.text !== 'string') continue;
    if (f.text.length > 5 * 1024 * 1024) { all.push({ skipped: true, file: f.name, reason: 'File larger than 5 MB' }); continue; }
    const groups = groupCloudVars(f.text, f.name);
    const consumed = new Set(groups.flatMap(g => g.values.flatMap(v => [v, normalizeSecret(v).value])));
    for (const g of groups) {
      const firstLine = Math.min(...Object.values(g.sources).map(x => x.line));
      all.push({ kind: 'cloud', provider: g.provider, cloud: g.fields, sources: g.sources, value: `cloud:${g.values.join('|')}`,
        fixes: [], warnings: [], placeholder: false, confidence: 'high', nameHint: g.fields.bucket || '', source: { file: f.name, line: firstLine, kind: f.kind || 'text' } });
    }
    all.push(...extractFromText(f.text, f.name, { ocr: !!f.ocr, kind: f.kind || 'text' }).filter(c => !consumed.has(c.value)));
  }
  const seen = new Set();
  return all.filter(c => c.skipped || (!seen.has(c.value) && seen.add(c.value))).map((c, i) => {
    if (c.skipped) return c;
    if (c.kind === 'cloud') {
      const cp = cloudProvider(c.provider);
      const dup = existingCloud.get(c.cloud.secretAccessKey || c.cloud.apiToken) || null;
      return { ...c, id: i, providerName: cp.name, masked: maskSecret(c.cloud.secretAccessKey || c.cloud.apiToken || ''), duplicateOf: dup,
        name: `${cp.name}${c.cloud.bucket ? ` · ${c.cloud.bucket}` : ''}`, selected: !dup, chainable: false };
    }
    if (c.oauth) {
      const op = OAUTH_PROVIDERS.some(x => x.id === (c.tokenProvider || c.provider)) ? (c.tokenProvider || c.provider) : 'custom';
      const dupTok = (data.oauthTokens || []).find(t => t.fields?.accessToken === c.value || t.fields?.refreshToken === c.value)?.name || null;
      return { ...c, id: i, kind: 'oauth', oauthProvider: op, providerName: oauthProvider(op).name, masked: maskSecret(c.value), duplicateOf: dupTok,
        name: c.nameHint && !/^\d+$/.test(c.nameHint) ? c.nameHint : `${oauthProvider(op).name} token`, selected: !c.placeholder && !dupTok, chainable: false };
    }
    const p = providers.find(x => x.id === c.provider);
    const providerName = p?.name || c.provider;
    return { ...c, id: i, kind: 'key', providerName, masked: maskSecret(c.value), duplicateOf: existing.get(c.value) || null,
      // The key's own label from the file (e.g. GROQ_API_KEY, "Work laptop"); never a provider prefix.
      name: c.nameHint && !/^\d+$/.test(c.nameHint) ? c.nameHint : (p && p.id !== 'custom' ? providerName : `Key from ${f0(c.source.file)}`),
      selected: !c.placeholder && !existing.has(c.value), chainable: !!p?.openaiBaseUrl };
  });
}

const f0 = (file = '') => String(file).split('/').pop() || 'pasted text';

/** Renderer / MCP-safe view of a candidate: no secret values. Cloud candidates list each field (secrets masked). */
export const publicCandidate = ({ value, original, cloud, values, ...rest }) => {
  const candidate = rest.providerInferred !== undefined ? { ...rest, providerInferred: !!rest.providerInferred } : rest;
  if (candidate.kind !== 'cloud') return candidate;
  const masked = publicCredential({ fields: cloud, provider: candidate.provider }).fields;
  const fields = {};
  for (const f of CLOUD_FIELDS) if (cloud?.[f.id]) fields[f.id] = { label: f.label, value: masked[f.id], secret: !!f.secret, from: candidate.sources?.[f.id]?.name || '' };
  return { ...candidate, sources: undefined, fields };
};

/**
 * Uploads → candidates. Each upload is { name, text } (pasted/plain) or { name, bytes } (any document:
 * PDF, Word, Excel, PowerPoint, OpenDocument, RTF, zip, images via OCR). Unreadable files come back as
 * { skipped: true, file, reason }.
 */
export async function scanUploads(uploads, vault) {
  const { extractDocument, kindLabel } = await import('./extract.js');
  const files = []; const skipped = [];
  for (const u of uploads) {
    if (!u) continue;
    if (typeof u.text === 'string') { files.push(u); continue; }
    try {
      const doc = await extractDocument(Buffer.from(u.bytes), u.name);
      if (!doc.text.trim()) { skipped.push({ skipped: true, file: u.name, reason: `${kindLabel(doc.kind)}: no text found` }); continue; }
      files.push({ name: u.name, text: doc.text, ocr: doc.ocr, kind: kindLabel(doc.kind) });
    } catch (e) {
      skipped.push({ skipped: true, file: u.name, reason: e.message || 'Could not read this file' });
    }
  }
  return [...scanFiles(files, vault), ...skipped];
}
