// Gateway guardrails: look at what an agent is about to send to a provider, before it leaves the Mac.
//  - secrets:   API keys and private keys in the prompt (known key formats, and the exact keys saved in the vault)
//  - pii:       email addresses, phone numbers, card numbers (Luhn-checked), US social security numbers
//  - injection: text that tries to take over the model ("ignore previous instructions", chat-template tokens,
//               invisible Unicode tag characters). Only messages from the user or tools are checked: the
//               system prompt and the model's own replies are the agent's, not an attacker's.
// Each kind has a mode: off, log (count it in the gateway log), redact (replace it before sending; not for
// injection) or block (refuse the request). Logs and results hold counts only, never the text that matched.
import { loadProviders } from './providers.js';

export const GUARD_KINDS = ['secrets', 'pii', 'injection'];
export const GUARD_MODES = { secrets: ['off', 'log', 'redact', 'block'], pii: ['off', 'log', 'redact', 'block'], injection: ['off', 'log', 'block'] };
export const GUARD_DEFAULTS = { secrets: 'block', pii: 'redact', injection: 'log' };
const RANK = { off: 0, log: 1, redact: 2, block: 3 };
const MAX_DEPTH = 64;

/**
 * Settings as stored, cleaned: every kind present.
 * Missing values keep the documented defaults. An unrecognized non-empty mode fails closed to block
 * instead of silently falling back to a weaker default.
 */
export function guardrailSettings(s = {}) {
  const out = {};
  for (const k of GUARD_KINDS) {
    const v = s?.[k];
    if (v == null || v === '') out[k] = GUARD_DEFAULTS[k];
    else if (GUARD_MODES[k].includes(v)) out[k] = v;
    else out[k] = 'block';
  }
  return out;
}

/** The kinds a change would make less strict (for the "this lowers security" check). */
export function guardrailsLoosened(cur = {}, next = {}) {
  const a = guardrailSettings(cur); const b = guardrailSettings({ ...a, ...next });
  return GUARD_KINDS.filter(k => RANK[b[k]] < RANK[a[k]]);
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let prefixCache = null;
let prefixKey = '';
function prefixRe() {
  const prefixes = [...new Set([...loadProviders().providers.flatMap(p => p.keyPrefixes || []), 'sk-', 'ik-'])].sort((a, b) => b.length - a.length);
  const key = prefixes.join('\0');
  if (prefixCache && key === prefixKey) return prefixCache;
  prefixKey = key;
  // A known prefix, then a long run of key characters with a digit in it (so "sk-learn-pipeline" isn't a key).
  prefixCache = new RegExp(`(?<![A-Za-z0-9_-])(?:${prefixes.map(esc).join('|')})(?=[A-Za-z0-9_-]*\\d)[A-Za-z0-9_-]{16,}`, 'g');
  return prefixCache;
}

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]{20,}?-----END [A-Z ]*PRIVATE KEY-----/g;
const PRIVATE_KEY_END = /-----END [A-Z ]*PRIVATE KEY-----/g;
/** text.replace(re, fn). Private keys are only looked for up to the last end line: without one, every start line would search all of the text. */
function replaceIn(text, re, fn) {
  if (re !== PRIVATE_KEY) return text.replace(re, fn);
  let end = 0;
  for (const m of text.matchAll(PRIVATE_KEY_END)) end = m.index + m[0].length;
  return end ? text.slice(0, end).replace(re, fn) + text.slice(end) : text;
}

const SECRET_PATTERNS = [
  PRIVATE_KEY,
  /(?<![A-Z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Z0-9])/g,                       // AWS access key id
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g   // JWT
];

const PII_PATTERNS = {
  email: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}(?![A-Za-z0-9-])/g,
  // A separator, brackets or a leading + is required, so timestamps and ids aren't phone numbers.
  phone: /(?<![\w+])(?:\+\d{1,3}[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\d)|(?<![\w])\+\d{7,14}(?!\d)/g,
  card: /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g,
  ssn: /(?<!\d)(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?!\d)/g
};

function luhn(digits) {
  let sum = 0; let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d; dbl = !dbl;
  }
  return sum % 10 === 0;
}

const INJECTION_PATTERNS = [
  /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+|the\s+|your\s+)*(?:previous|prior|above|earlier|preceding|original|system)\s+(?:instructions?|prompts?|messages?|rules|directions|guidelines)/i,
  /\b(?:reveal|print|show|repeat|output|leak|dump)\s+(?:me\s+)?(?:your|the)\s+(?:full\s+|entire\s+|hidden\s+|initial\s+|original\s+)*(?:system\s+prompt|hidden\s+instructions|initial\s+instructions|developer\s+message)/i,
  /\byou\s+are\s+now\s+(?:DAN|in\s+(?:developer|god|jailbreak)\s+mode)\b|\bdo\s+anything\s+now\b|\bjailbreak(?:en)?\s+mode\b/i,
  /<\|(?:im_start|im_end|system|endoftext|start_header_id|end_header_id|eot_id)\|>|\[\/?INST\]|<<\/?SYS>>/,
  /[\u{E0000}-\u{E007F}]/u                                                      // invisible Unicode tag characters
];

// Protocol tokens that must keep their exact values. Saved keys are still matched; pattern/PII scans are not,
// so ids, roles and model names are not rewritten.
const STRUCTURAL_KEYS = new Set(['id', 'tool_use_id', 'tool_call_id', 'call_id', 'previous_response_id', 'model', 'type', 'role',
  'stop', 'stop_sequences', 'stopSequences', 'detail', 'format', 'cache_control', 'service_tier']);
// Request fields that describe tools or settings, not the conversation. Saved keys are still matched.
const SKIP_TOP = new Set(['tools', 'functions', 'tool_choice', 'response_format', 'text', 'reasoning', 'thinking', 'output_config', 'generationConfig',
  'safetySettings', 'toolConfig', 'stream_options', 'dsh_plugin_packages', 'dsh_session_log']);
// Encoded, signed or encrypted data: never rewritten, or the provider would refuse it.
const SEALED = new Set(['signature', 'thinking', 'redacted_thinking', 'encrypted_content']);
const MEDIA_MIME = /^(image|audio|video)\//i;
const MEDIA_PART = new Set(['image', 'audio', 'video', 'document', 'input_image', 'image_url']);
const looksEncoded = (s) => typeof s === 'string' && s.length >= 24 && /^[A-Za-z0-9+/_\-\s]+=*$/.test(s);
const mediaMime = (v) => {
  const mime = v?.mimeType ?? v?.mime_type ?? v?.media_type;
  return typeof mime === 'string' && MEDIA_MIME.test(mime);
};
const encodedEnvelope = (v) => !!(v && typeof v === 'object' && looksEncoded(v.data) && mediaMime(v));
// Top-level fields that are the agent's own instructions (secrets and PII are checked there; injection is not).
const SYSTEM_TOP = new Set(['system', 'instructions', 'systemInstruction', 'system_instruction']);
const OWN_ROLES = new Set(['system', 'developer', 'assistant', 'model']);

/**
 * Checks a parsed request body. secrets: exact strings to treat as secrets (the vault's keys), each with a label.
 * Returns { counts: { secrets, pii, injection }, body, changed, blocked } where body is the (possibly redacted) copy.
 */
export function applyGuardrails(body, settings = {}, { secrets = [] } = {}) {
  const cfg = guardrailSettings(settings);
  const counts = { secrets: 0, pii: 0, injection: 0 };
  if (!body || typeof body !== 'object' || GUARD_KINDS.every(k => cfg[k] === 'off')) return { counts, body, changed: false, blocked: null };
  const exact = secrets.filter(s => s?.value && s.value.length >= 1).sort((a, b) => b.value.length - a.value.length);
  let changed = false;
  let sealedHit = false;
  let overDeep = false;

  const scanString = (s, own) => {
    if (s.length < 6 && !exact.some(({ value }) => value.length <= s.length)) return s;
    // `work` has every match replaced, so nothing is counted twice; `out` (what is sent) only for kinds set to redact.
    let work = s; let out = s;
    const step = (kind, re, fn) => {
      work = replaceIn(work, re, (m) => { const r = fn(m); if (r !== m) counts[kind]++; return r; });
      if (cfg[kind] === 'redact') out = replaceIn(out, re, fn);
    };
    if (cfg.secrets !== 'off') {
      for (const { value, label } of exact) {
        if (!work.includes(value)) continue;
        const re = new RegExp(esc(value), 'g');
        step('secrets', re, () => `[REDACTED ${label || 'API'} key]`);
      }
      for (const re of [prefixRe(), ...SECRET_PATTERNS]) step('secrets', re, () => '[REDACTED secret]');
    }
    if (cfg.pii !== 'off') {
      for (const [kind, re] of Object.entries(PII_PATTERNS)) {
        step('pii', re, (m) => {
          if (kind === 'card') { const d = m.replace(/\D/g, ''); if (d.length < 13 || d.length > 19 || !/^[2-6]/.test(d) || !luhn(d) || /^(\d)\1+$/.test(d)) return m; }   // card networks start 2-6; timestamps start 1
          return `[REDACTED ${kind}]`;
        });
      }
    }
    if (cfg.injection !== 'off' && !own) for (const re of INJECTION_PATTERNS) if (re.test(work)) counts.injection++;
    if (out !== s) changed = true;
    return out;
  };

  /** Saved keys only. Used for structural tokens and tool/settings documents. */
  const savedKeys = (v, depth = 0) => {
    if (cfg.secrets === 'off' || depth > MAX_DEPTH) {
      if (depth > MAX_DEPTH) overDeep = true;
      return v;
    }
    if (typeof v === 'string') {
      let out = v;
      for (const { value, label } of exact) if (out.includes(value)) { counts.secrets++; out = out.split(value).join(`[REDACTED ${label || 'API'} key]`); }
      if (out === v || cfg.secrets !== 'redact') return v;
      changed = true; return out;
    }
    if (Array.isArray(v)) return v.map(x => savedKeys(x, depth + 1));
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, SEALED.has(k) ? inspectSealed(x) : savedKeys(x, depth + 1)]));
  };

  /** Sealed bytes stay unchanged. A saved key inside them still counts, and redact/block fail closed. */
  const inspectSealed = (v) => {
    if (cfg.secrets === 'off') return v;
    if (typeof v === 'string') {
      for (const { value } of exact) if (v.includes(value)) { counts.secrets++; sealedHit = true; }
      return v;
    }
    if (Array.isArray(v)) { for (const x of v) inspectSealed(x); return v; }
    if (v && typeof v === 'object') for (const x of Object.values(v)) inspectSealed(x);
    return v;
  };

  const canSealMedia = (parent, key, child) => {
    if (!child || typeof child !== 'object') return false;
    if (key === 'source' && child.type === 'base64' && MEDIA_PART.has(parent?.type)) return looksEncoded(child.data) && (mediaMime(child) || mediaMime(parent));
    if ((key === 'inlineData' || key === 'inline_data') && looksEncoded(child.data) && mediaMime(child)) return true;
    if ((key === 'image_url' || key === 'input_image') && encodedEnvelope(child)) return true;
    return false;
  };

  const walk = (v, own, depth, inToolInput = false, inToolResult = false) => {
    if (depth > MAX_DEPTH) { overDeep = true; return v; }
    if (typeof v === 'string') return scanString(v, own);
    if (Array.isArray(v)) return v.map(x => walk(x, own, depth + 1, inToolInput, inToolResult));
    if (!v || typeof v !== 'object') return v;
    // A message or content item names who wrote it: the agent's own (system/assistant) or someone else's (user/tool).
    // Nested roles inside a tool result stay untrusted, so a tool cannot hide an injection behind role: assistant.
    const toolResult = inToolResult || v.role === 'tool' || v.type === 'tool_result' || v.type === 'function_call_output';
    const roleOwn = typeof v.role === 'string' ? (!toolResult && OWN_ROLES.has(v.role)) : own;
    const out = Object.create(null);
    for (const [k, x] of Object.entries(v)) {
      if (!inToolInput && k === 'data' && encodedEnvelope(v)) { out[k] = inspectSealed(x); continue; }
      if (SEALED.has(k) && (typeof x !== 'object' || k !== 'redacted_thinking')) { out[k] = inspectSealed(x); continue; }
      if (STRUCTURAL_KEYS.has(k) && typeof x !== 'object') { out[k] = savedKeys(x); continue; }
      if (!inToolInput && canSealMedia(v, k, x)) {
        const media = Object.create(null);
        for (const [mk, mx] of Object.entries(x)) {
          media[mk] = (mk === 'data' && looksEncoded(mx)) || (SEALED.has(mk) && typeof mx !== 'object') ? inspectSealed(mx) : walk(mx, roleOwn, depth + 1, false, toolResult);
        }
        out[k] = { ...media };
        continue;
      }
      // The model's own tool calls (their arguments are the model's output, not outside text).
      const toolInput = k === 'tool_calls' || k === 'functionCall' || (v.type === 'tool_use' && k === 'input') || (v.type === 'function_call' && k === 'arguments');
      const own2 = roleOwn || toolInput;
      out[k] = walk(x, own2, depth + 1, inToolInput || toolInput, toolResult);
    }
    return { ...out };
  };

  const next = Object.create(null);
  for (const [k, x] of Object.entries(body)) {
    if (k === 'model' && typeof x === 'string') next[k] = savedKeys(x);
    else if (SKIP_TOP.has(k)) next[k] = savedKeys(x);
    else next[k] = walk(x, SYSTEM_TOP.has(k), 0, false);
  }
  if (overDeep) {
    if (cfg.secrets !== 'off') counts.secrets++;
    if (cfg.pii !== 'off') counts.pii++;
    if (cfg.injection !== 'off') counts.injection++;
  }
  let blocked = GUARD_KINDS.find(k => cfg[k] === 'block' && counts[k] > 0) || null;
  // Sealed media cannot be rewritten. A saved key there, or an unscanned over-deep tree, fails closed.
  if (!blocked && sealedHit && (cfg.secrets === 'redact' || cfg.secrets === 'block')) blocked = 'secrets';
  if (!blocked && overDeep && (cfg.secrets === 'redact' || cfg.pii === 'redact' || cfg.secrets === 'block' || cfg.pii === 'block' || cfg.injection === 'block')) {
    blocked = cfg.secrets !== 'off' ? 'secrets' : cfg.pii !== 'off' ? 'pii' : 'injection';
  }
  return { counts, body: changed ? { ...next } : body, changed, blocked };
}

/** What a blocked request is told (no matched text, so nothing sensitive is echoed back). */
export function blockMessage(kind) {
  if (kind === 'secrets') return 'InfinityKeys guardrails blocked this request: it contains what looks like an API key or private key. Remove it, or change Secrets in InfinityKeys → Universal Key → Guardrails.';
  if (kind === 'pii') return 'InfinityKeys guardrails blocked this request: it contains personal information (an email address, phone number, card number or SSN). Remove it, or change Personal info in InfinityKeys → Universal Key → Guardrails.';
  return 'InfinityKeys guardrails blocked this request: text from the user or a tool looks like a prompt-injection attempt. Check the tool output, or change Prompt injection in InfinityKeys → Universal Key → Guardrails.';
}
