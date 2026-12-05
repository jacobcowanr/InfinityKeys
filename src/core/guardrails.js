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
export const GUARD_DEFAULTS = { secrets: 'log', pii: 'off', injection: 'log' };
const RANK = { off: 0, log: 1, redact: 2, block: 3 };

/** Settings as stored, cleaned: every kind present, unknown modes back to the default. */
export function guardrailSettings(s = {}) {
  const out = {};
  for (const k of GUARD_KINDS) out[k] = GUARD_MODES[k].includes(s?.[k]) ? s[k] : GUARD_DEFAULTS[k];
  return out;
}

/** The kinds a change would make less strict (for the "this lowers security" check). */
export function guardrailsLoosened(cur = {}, next = {}) {
  const a = guardrailSettings(cur); const b = guardrailSettings({ ...a, ...next });
  return GUARD_KINDS.filter(k => RANK[b[k]] < RANK[a[k]]);
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
let prefixCache = null;
function prefixRe() {
  if (prefixCache) return prefixCache;
  const prefixes = [...new Set([...loadProviders().providers.flatMap(p => p.keyPrefixes || []), 'sk-', 'ik-'])].sort((a, b) => b.length - a.length);
  // A known prefix, then a long run of key characters with a digit in it (so "sk-learn-pipeline" isn't a key).
  prefixCache = new RegExp(`(?<![A-Za-z0-9_-])(?:${prefixes.map(esc).join('|')})(?=[A-Za-z0-9_-]*\\d)[A-Za-z0-9_-]{16,}`, 'g');
  return prefixCache;
}

const SECRET_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]{20,}?-----END [A-Z ]*PRIVATE KEY-----/g,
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

// Keys whose string values are never user text: ids, roles, base64 data, signatures, addresses, model names.
const SKIP_KEYS = new Set(['data', 'signature', 'thinking', 'redacted_thinking', 'encrypted_content', 'url', 'image_url', 'file_id', 'fileUri', 'file_uri',
  'id', 'tool_use_id', 'tool_call_id', 'call_id', 'previous_response_id', 'model', 'type', 'role', 'name', 'media_type', 'mime_type', 'mimeType',
  'stop', 'stop_sequences', 'stopSequences', 'detail', 'format', 'cache_control', 'service_tier', 'user', 'metadata']);
// Request fields that describe tools or settings, not the conversation.
const SKIP_TOP = new Set(['tools', 'functions', 'tool_choice', 'response_format', 'text', 'reasoning', 'thinking', 'output_config', 'generationConfig',
  'safetySettings', 'toolConfig', 'metadata', 'stream_options', 'dsh_plugin_packages', 'dsh_session_log']);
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
  const exact = secrets.filter(s => s?.value && s.value.length >= 12).sort((a, b) => b.value.length - a.value.length);
  let changed = false;

  const scanString = (s, own) => {
    if (s.length < 6) return s;
    // `work` has every match replaced, so nothing is counted twice; `out` (what is sent) only for kinds set to redact.
    let work = s; let out = s;
    const step = (kind, re, fn) => {
      work = work.replace(re, (m) => { const r = fn(m); if (r !== m) counts[kind]++; return r; });
      if (cfg[kind] === 'redact') out = out.replace(re, fn);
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

  const walk = (v, own, depth) => {
    if (depth > 64) return v;
    if (typeof v === 'string') return scanString(v, own);
    if (Array.isArray(v)) return v.map(x => walk(x, own, depth + 1));
    if (!v || typeof v !== 'object') return v;
    // A message or content item names who wrote it: the agent's own (system/assistant) or someone else's (user/tool).
    const roleOwn = typeof v.role === 'string' ? OWN_ROLES.has(v.role) : own;
    const out = Object.create(null);
    for (const [k, x] of Object.entries(v)) {
      if (SKIP_KEYS.has(k) && typeof x !== 'object') { out[k] = x; continue; }
      if (k === 'data' || k === 'signature' || k === 'thinking' || k === 'encrypted_content') { out[k] = x; continue; }
      if (k === 'source' && x && typeof x === 'object' && x.type === 'base64') { out[k] = x; continue; }
      if ((k === 'inlineData' || k === 'inline_data' || k === 'image_url' || k === 'input_image') && x && typeof x === 'object') { out[k] = x; continue; }
      // The model's own tool calls (their arguments are the model's output, not outside text).
      const own2 = roleOwn || k === 'tool_calls' || k === 'functionCall' || (v.type === 'tool_use' && k === 'input') || (v.type === 'function_call' && k === 'arguments');
      out[k] = walk(x, own2, depth + 1);
    }
    return { ...out };
  };

  const next = Object.create(null);
  for (const [k, x] of Object.entries(body)) {
    if (SKIP_TOP.has(k) || (k === 'model' && typeof x === 'string')) next[k] = x;
    else next[k] = walk(x, SYSTEM_TOP.has(k), 0);
  }
  const blocked = GUARD_KINDS.find(k => cfg[k] === 'block' && counts[k] > 0) || null;
  return { counts, body: changed ? { ...next } : body, changed, blocked };
}

/** What a blocked request is told (no matched text, so nothing sensitive is echoed back). */
export function blockMessage(kind) {
  if (kind === 'secrets') return 'InfinityKeys guardrails blocked this request: it contains what looks like an API key or private key. Remove it, or change Secrets in InfinityKeys → Universal Key → Guardrails.';
  if (kind === 'pii') return 'InfinityKeys guardrails blocked this request: it contains personal information (an email address, phone number, card number or SSN). Remove it, or change Personal info in InfinityKeys → Universal Key → Guardrails.';
  return 'InfinityKeys guardrails blocked this request: text from the user or a tool looks like a prompt-injection attempt. Check the tool output, or change Prompt injection in InfinityKeys → Universal Key → Guardrails.';
}
