// Universal-key gateway. Agents call http://127.0.0.1:<port>/v1 (OpenAI format)
// or /anthropic (Anthropic format) with the universal key or a scoped ik- key.
// The gateway walks the fallback chain and retries the next working key on any
// failure, so a dead, rate-limited or out-of-credit key never ends a session.
// It also meters tokens and spend, enforces caps and scoped-key limits, resolves
// ik:* model aliases, serves the opt-in response cache and writes the audit trail.
// Real provider keys never leave this process.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { getProvider, isDirectNonChatCredential, keyDestinationConfirmed } from './providers.js';
import { UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, universalKeyMigrationNotice } from './agent-setup.js';
import path from 'node:path';
import { gatewayLogFile, profileId, APP_ROOT } from './paths.js';
import { secretSafeUrl, fetchSameOrigin, allowedGatewayHost, allowedHostFor, isLoopbackAddress, isLocalHost, canBindRemoteHost, isVerifiedSelfTailscaleHost, hostFromHeader, isTailscaleIp } from './net.js';
import { startAttempt, keyGeneration, flushPerformance, outcomeFor } from './performance.js';
import { createUse } from './server-use.js';
import { usageFromJson, SseUsage, promptChars, estimateTokens, recordUsage, capStatus, spent } from './usage.js';
import { estimateCost, isFree, priceFor, listPriceCost, rebuildCost } from './pricing.js';
import { createSwitchTracker } from './cache-switch.js';
import { isAlias, resolveAlias, anthropicModelFor, ALIASES, EXPLICIT_ALIAS } from './routing.js';
import { TIERS, tierAllows, tierClass } from './tiers.js';
import { modelAllowed } from './model-match.js';
import { localTargets } from './local-chat.js';
import { findCombo, comboCandidates, createComboState, contextRequirement } from './combos.js';
import { createResilience, modelUnavailable } from './breaker.js';
import { canTestPrompt, serverDown } from './server-link.js';
import { anthropicToOpenAIRequest, openAIToAnthropicResponse, openAIErrorToAnthropic, OpenAIToAnthropicStream, anthropicMessageToSse, estimateInputTokens } from './translate.js';
import { parseGeminiPath, geminiPathFor, withoutKeyParam, geminiToOpenAIRequest, openAIToGeminiResponse, openAIErrorToGemini, OpenAIToGeminiStream, geminiToSse, estimateGeminiTokens } from './gemini.js';
import { responsesTranslatable, responsesToChatRequest, chatToResponsesResponse, ChatToResponsesStream, responsesToSse } from './responses.js';
import { cacheable, cacheKey, cacheGet, cachePut } from './cache.js';
import { applyGuardrails, blockMessage } from './guardrails.js';
import { LOCAL_SPEECH_PATH, LOCAL_SPEECH_MAX_BODY, speechText, isWav, renderLocalSpeech } from './local-speech.js';
import { LOCAL_DSH_PREFIX, LOCAL_DSH_BODY_LIMIT, parseLocalDshPath, planLocalDsh, runLocalDsh } from './local-dsh.js';
import { LOCAL_VIDEO_TEXT_PATH, LOCAL_VIDEO_TEXT_MAX_BODY, localVideoTextFormat, validateLocalVideo, recognizeLocalVideoText, validVideoTextResult, InvalidOcrVideo, VideoTextUnavailable } from './local-video-text.js';
import { LOCAL_IMAGE_LABELS_PATH, IMAGE_LABELS_MAX_BYTES, imageLabelsFormat, validateImageLabelsInput, recognizeLocalImageLabels, validImageLabelsResult, InvalidLabelImage, ImageLabelsUnavailable } from './local-image-labels.js';
import { LOCAL_IMAGE_TEXT_PATH, IMAGE_MAX_BYTES, imageTextFormat, validateImageTextInput, validImageTextResult, recognizeLocalImageText, InvalidOcrImage, ImageTextUnavailable } from './local-image-text.js';
import { LOCAL_TRANSCRIBE_PATH, LOCAL_TRANSCRIBE_MAX_BODY, normalizeTranscriptionAudio, localTranscriptionFormat, transcribeLocalWav, TranscriptionUnavailable } from './local-transcription.js';
import { LOCAL_PIPELINE_PATHS, LOCAL_PIPELINE_BODY_MAX, PipelineError, planLocalPipeline, summarizeLocalPipeline, runLocalPipeline } from './local-pipeline.js';
import { appendAudit } from './audit.js';
import { chainHolder, universalSecrets, vaultSecrets } from './vault.js';
import { isRetired } from './lifecycle.js';
import { isTokenKey } from '../renderer/token-kind.js';
import { APPROVAL_HEADER, APPROVAL_MAX_AGE_MS, approvalMac, macMatches } from './approval-auth.js';

const HOP_HEADERS = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);
const ANTHROPIC_BASE = 'https://api.anthropic.com';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com';
const MASTER = { agent: 'master', agentLabel: 'Universal key', scoped: null, master: true, slot: 1 };
const NETWORK = { agent: 'network', agentLabel: 'Network access key', scoped: null };
const REQUEST_ERRORS = new Set([400, 404, 405, 409, 413, 415, 422, 431]);   // this provider can't take this request: try the next key, no cooldown

// Bodies that mean "this key is out of tokens / credits / quota", whatever the status code
// (OpenAI 429 insufficient_quota, Anthropic 400 "credit balance is too low", 403 billing errors,
// OpenRouter 402, DeepSeek "Insufficient Balance", ...).
const OUT_OF_CREDIT = /insufficient[_ ]quota|exceeded your current quota|quota (has been )?exceeded|out of (credits|tokens|quota)|credit balance (is )?too low|insufficient (credits?|balance|funds)|insufficient_balance|not enough credits|billing (hard )?limit|billing[_ ]not[_ ]active|payment required|requires (more )?credits|no credits|account (is )?(suspended|deactivated) for (non-?payment|billing)/i;

// A 403 about what was written (OpenRouter moderation, content policies) says nothing about the key, unless it is the account that was flagged.
const REFUSED_TEXT = /moderation|flagged|content[_ ]policy|safety system/i;
const REFUSED_ACCOUNT = /\b(account|organi[sz]ation|api[_ ]key|user)\b[^.]{0,60}\b(flagged|suspended|disabled|deactivated|banned|blocked)\b/i;

/**
 * Why an upstream request failed: 'no_credits' | 'rate_limited' | 'auth' | 'request' | 'server' (provider_down).
 * Every kind fails over to the next key in the same request; the kind only decides the cooldown
 * and the key's health state.
 */
export function classifyFailure(status, text = '') {
  const body = String(text || '').slice(0, 4000);
  if (status === 403 && REFUSED_TEXT.test(body) && !REFUSED_ACCOUNT.test(body)) return 'request';
  if (status === 402 || ([400, 403, 429].includes(status) && OUT_OF_CREDIT.test(body))) return 'no_credits';
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'auth';
  if (REQUEST_ERRORS.has(status)) return 'request';
  return 'server';
}
const LOW_ROOM = 0.05;                                   // under 5% of the rate limit left = "nearly out"

/** "6m0s", "1.5s", "250ms", "30" (seconds) or an HTTP/ISO date -> milliseconds from now. */
export function parseResetMs(v, nowMs = Date.now()) {
  if (v == null || v === '') return null;
  const str = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(str)) return Math.round(Number(str) * 1000);
  if (/^(\d+(\.\d+)?(ms|h|m|s))+$/i.test(str)) {
    let ms = 0;
    for (const [, n, u] of str.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/gi)) ms += Number(n) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[u.toLowerCase()];
    return Math.round(ms);
  }
  const t = Date.parse(str);
  return Number.isNaN(t) ? null : Math.max(0, t - nowMs);
}

/** Request rate-limit headers (OpenAI/Groq/OpenRouter style, or Anthropic) -> { remaining, limit, resetAt, seenAt } | null. */
export function readRateLimit(headers, nowMs = Date.now()) {
  if (!headers?.get) return null;
  const pick = (...names) => { for (const n of names) { const v = headers.get(n); if (v != null && v !== '') return v; } return null; };
  const rem = pick('x-ratelimit-remaining-requests', 'anthropic-ratelimit-requests-remaining', 'x-ratelimit-remaining', 'ratelimit-remaining');
  if (rem == null || Number.isNaN(Number(rem))) return null;
  const lim = pick('x-ratelimit-limit-requests', 'anthropic-ratelimit-requests-limit', 'x-ratelimit-limit', 'ratelimit-limit');
  const reset = parseResetMs(pick('x-ratelimit-reset-requests', 'anthropic-ratelimit-requests-reset', 'x-ratelimit-reset', 'ratelimit-reset'), nowMs);
  return { remaining: Number(rem), limit: lim != null && !Number.isNaN(Number(lim)) ? Number(lim) : null, resetAt: reset == null ? null : nowMs + reset, seenAt: nowMs };
}

/** Only comments so far (": OPENROUTER PROCESSING")? They say that the provider is still working, not what it answers. */
const onlyComments = text => text.split(/\r?\n/).every(l => !l.trim() || l.startsWith(':'));

/** Incremental check: has the SSE prelude seen only comment/blank lines so far? (0 = line start, 1 = whitespace, 2 = comment) */
function preludeOnlyCommentsStill(state, buf) {
  if (!state.ok) return false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0x0a || b === 0x0d) { state.kind = 0; continue; }
    if (state.kind === 2) continue;
    if (state.kind === 0) {
      if (b === 0x3a) state.kind = 2;
      else if (b === 0x20 || b === 0x09 || b === 0x0b || b === 0x0c) state.kind = 1;
      else { state.ok = false; return false; }
    } else if (b !== 0x20 && b !== 0x09 && b !== 0x0b && b !== 0x0c) { state.ok = false; return false; }
  }
  return state.ok;
}

/** A shared streaming reply must not echo a provider's late error text. Sanitises SSE `data:` error payloads. */
function sharedSseErrorPayload(j) {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const failed = j.type === 'response.failed' || (j.response && (j.response.status === 'failed' || j.response.error));
  if (!j.error && j.type !== 'error' && !failed) return null;
  const message = 'The provider could not complete the stream.';
  if (failed) return { type: 'response.failed', response: { status: 'failed', error: { code: 'server_error', message } } };
  if (j.type === 'error') return { type: 'error', error: { type: 'api_error', message } };
  if (j.error && typeof j.error === 'object' && !j.error.type && (typeof j.error.code === 'number' || typeof j.error.status === 'string')) {
    return { error: { code: 500, message, status: 'INTERNAL' } };
  }
  return { error: { type: 'infinitykeys_upstream', message } };
}

function createSharedSseSanitizer() {
  const decoder = new StringDecoder('utf8');
  let pending = '';
  const line = (raw, ending) => {
    const m = /^data:(.*)$/.exec(raw);
    if (!m) return raw + ending;
    const payload = m[1].trim();
    if (!payload || payload === '[DONE]') return raw + ending;
    let j; try { j = JSON.parse(payload); } catch { return raw + ending; }
    const replacement = sharedSseErrorPayload(j);
    return replacement ? `data: ${JSON.stringify(replacement)}${ending}` : raw + ending;
  };
  const process = (text) => {
    pending += text;
    let out = ''; let at;
    while ((at = pending.indexOf('\n')) >= 0) {
      const raw = pending.slice(0, at); pending = pending.slice(at + 1);
      const cr = raw.endsWith('\r');
      out += line(cr ? raw.slice(0, -1) : raw, cr ? '\r\n' : '\n');
    }
    return out;
  };
  return {
    push(data) { return process(typeof data === 'string' ? data : decoder.write(data)); },
    end() {
      let out = process(decoder.end());
      if (pending) { out += line(pending, ''); pending = ''; }
      return out;
    }
  };
}

/** Does the first SSE event report an error (some providers answer 200 and then stream an error)? */
export function sseStartsWithError(text = '') {
  const ev = String(text).replace(/\r/g, '').split('\n').filter(l => !l.startsWith(':')).join('\n').split('\n\n').map(x => x.trim()).find(Boolean) || '';
  if (/^event:\s*error\s*$/m.test(ev)) return true;
  const data = ev.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
  if (!data || data === '[DONE]') return false;
  try { const j = JSON.parse(data); return !!(j && typeof j === 'object' && (j.error || j.type === 'error')); } catch { return false; }
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function json(res, status, obj, extra = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 32 * 1024 * 1024, signal) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    const finish = (err, data) => {
      signal?.removeEventListener('abort', abort);
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      if (err) reject(err);
      else resolve(data);
    };
    const abort = () => { req.pause(); finish(signal.reason); };
    const onData = c => {
      size += c.length;
      if (size > limit) { const e = new Error('Request body exceeds the size limit'); e.status = 413; req.pause(); finish(e); }
      else chunks.push(c);
    };
    const onEnd = () => finish(null, Buffer.concat(chunks));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', err => finish(err));
  });
}

const MAX_PROVIDER_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_PROVIDER_ERROR_BYTES = 256 * 1024;
const MAX_APPROVAL_RESPONSE_BYTES = 64 * 1024;
const MAX_SSE_PRELUDE_BYTES = 256 * 1024;

/** Read a buffered provider response, aborting as soon as it exceeds the byte budget. */
async function readResponseBuffer(body, limit, onChunk) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader(); const chunks = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      onChunk?.(chunk);
      total += chunk.length;
      if (total > limit) throw Object.assign(new Error('Provider response exceeds the size limit'), { code: 'IK_RESPONSE_TOO_LARGE' });
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, total);
  } finally { await reader.cancel().catch(() => {}); }
}

/** Read at most `limit` bytes of a response body as UTF-8 text (used for errors and approval answers). */
async function readResponseText(body, limit) {
  if (!body) return { text: '', truncated: false };
  const reader = body.getReader(); const chunks = []; let total = 0; let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      const remain = limit - total;
      if (chunk.length > remain) {
        if (remain > 0) chunks.push(chunk.subarray(0, remain));
        total = limit; truncated = true; break;
      }
      chunks.push(chunk); total += chunk.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  return { text: Buffer.concat(chunks, total).toString('utf8'), truncated };
}

/** A request path as a route only: no query string or fragment, and long IDs or numbers replaced by :id. */
export function routeOnly(p) {
  return String(p || '').split(/[?#]/)[0].split('/')
    .map(seg => (/^\d+$/.test(seg) || seg.length > 40 || /^[A-Za-z0-9_-]{24,}$/.test(seg) ? ':id' : seg)).join('/').slice(0, 120);
}

/** A failed attempt's error as a short category, never the raw message (which can carry URLs or provider text). */
export function errorCategory(err) {
  const e = String(err ?? '');
  if (!e) return undefined;
  if (/timeout|timed out/i.test(e)) return 'timeout';
  if (/redirect/i.test(e)) return 'redirect refused';
  if (/no usable base URL/i.test(e)) return 'no usable base URL';
  if (/stream failed/i.test(e)) return 'stream failed';
  if (/stream opened with an error/i.test(e)) return 'stream error';
  if (/not translatable/i.test(e)) return 'not translatable';
  if (/^E[A-Z0-9_]{2,40}$/.test(e) || /^UND_ERR_[A-Z_]{2,40}$/.test(e)) return e;   // Node / undici error codes
  return 'network error';
}

/** What the activity log keeps of an event: routes not URLs, status codes and error categories not messages. */
export function safeLogEvent(e) {
  const out = { ...e };
  if ('path' in out) out.path = routeOnly(out.path);
  if (Array.isArray(out.attempts)) {
    out.attempts = out.attempts.map(a => ({ key: a.key, provider: a.provider, ...(a.status != null ? { status: a.status } : {}),
      ...(a.reason ? { reason: a.reason } : {}), ...(a.error != null ? { error: errorCategory(a.error) } : {}) }));
  }
  return out;
}

// Activity and health screens only display recent events. Read backwards in bounded
// blocks, keeping bytes together until after line boundaries are known (UTF-8 safe).
const LOG_TAIL_BLOCK = 32 * 1024;
const LOG_MAX_BYTES = 2_000_000;
const LOG_MAX_ENTRIES = 2000;
export function readGatewayLog(limit = 100) {
  const count = Math.min(LOG_MAX_ENTRIES, Math.floor(Number(limit)));
  if (!Number.isFinite(count) || count < 1) return [];
  let fd;
  try {
    fd = fs.openSync(gatewayLogFile(), 'r');
    let cursor = fs.fstatSync(fd).size;
    let bytes = 0, newlines = 0;
    const blocks = [];
    while (cursor > 0 && bytes < LOG_MAX_BYTES && newlines <= count) {
      const size = Math.min(cursor, LOG_TAIL_BLOCK, LOG_MAX_BYTES - bytes);
      cursor -= size;
      const block = Buffer.allocUnsafe(size);
      const got = fs.readSync(fd, block, 0, size, cursor);
      if (got !== size) return []; // File truncated while reading.
      blocks.push(block);
      bytes += got;
      for (const byte of block) if (byte === 10) newlines++;
    }
    let tail = Buffer.concat(blocks.reverse(), bytes);
    if (cursor > 0) { // Never parse a leading partial record.
      const first = tail.indexOf(10);
      if (first < 0) return [];
      tail = tail.subarray(first + 1);
    }
    const events = [];
    const lines = tail.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0 && events.length < count; i--) {
      if (!lines[i].trim()) continue;
      try {
        const e = JSON.parse(lines[i]);
        if (e && typeof e === 'object' && !Array.isArray(e)) events.push(safeLogEvent(e));
      } catch { /* Ignore a malformed record without discarding newer valid events. */ }
    }
    return events;
  } catch { return []; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

export { modelAllowed };

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

/** What is wrong with the shape of a request, or ''. Entries that are empty or not objects can't be checked, translated or answered. */
function brokenShape(body) {
  const isObject = x => !!x && typeof x === 'object' && !Array.isArray(x);
  for (const k of ['messages', 'contents']) if (Array.isArray(body[k]) && !body[k].every(isObject)) return `Every entry in "${k}" must be an object.`;
  for (const k of ['messages', 'contents', 'input', 'system', 'tools']) {
    if (!Array.isArray(body[k])) continue;
    for (const entry of body[k]) {
      if (entry === null) return `"${k}" has an empty (null) entry.`;
      for (const inner of ['content', 'parts']) if (Array.isArray(entry[inner]) && entry[inner].includes(null)) return `"${inner}" in "${k}" has an empty (null) entry.`;
    }
  }
  return '';
}

// Upstream timeouts: a dead or hung provider must not stall failover. Until the provider sends response
// headers (and, for streams, the first chunk) the wait is short; once bytes flow the long limit applies.
// A key on this machine or the local network (Ollama, LM Studio, llama.cpp…) gets the longer `local` wait:
// a local model may have to load into memory and read a long agent prompt before its first token.
// Settings → Universal Key can change all three (settings.gateway.firstByteStreamSec / firstBytePlainSec / localFirstByteSec).
export const FIRST_BYTE_MS = { stream: 15_000, plain: 60_000, local: 180_000 };
export const TOTAL_MS = 600_000;   // the longest silence once an answer has started, and the most a first-byte setting can ask for

/**
 * How long one attempt may wait for its first byte, in ms. A setting (seconds, 1–600) wins over `defaults`;
 * a local upstream waits at least the local wait.
 */
export function firstByteWaitMs({ stream = false, local = false, gw = {}, defaults = FIRST_BYTE_MS } = {}) {
  const ms = (sec, fallback) => { const n = Number(sec); return Number.isFinite(n) && n > 0 ? Math.min(n, TOTAL_MS / 1000) * 1000 : fallback; };
  const base = stream ? ms(gw?.firstByteStreamSec, defaults.stream) : ms(gw?.firstBytePlainSec, defaults.plain);
  if (!local) return base;
  return Math.max(base, ms(gw?.localFirstByteSec, defaults.local ?? Math.max(defaults.stream, defaults.plain)));
}

/** Is this upstream URL on this machine or the local network? */
export function isLocalUpstream(url) {
  try { return isLocalHost(new URL(url).hostname); } catch { return false; }
}

/** Approval-dialog limiter: one dialog at a time, a cap per window, and a cool-off after a denial.
 *  A request from this computer may ask while a remote connection's window waits, and starting it closes
 *  the remote one (onReplaced), so a connected app can never keep local agents from asking. */
export function createApprovalLimiter({ now = () => Date.now(), max = 10, windowMs = 10 * 60_000, deniedCooloffMs = 30_000 } = {}) {
  let pending = null;   // { remote, onReplaced } while a dialog is waiting
  let recent = []; const denied = new Map();
  let recentRemote = [];
  const remoteMax = Math.max(1, Math.floor(max / 2));
  const keyOf = (info) => `${info.action}|${info.requester}|${info.keyName}`;
  return {
    /** null = may ask; otherwise the reason to refuse without showing a dialog */
    check(info, { remote = false } = {}) {
      const t = now();
      if (pending && (remote || !pending.remote)) return 'another approval request is already waiting';
      if (remote) {
        recentRemote = recentRemote.filter(x => t - x < windowMs);
        if (recentRemote.length >= remoteMax) return `too many approval requests (max ${remoteMax} per ${Math.round(windowMs / 60_000)} minutes)`;
      } else {
        recent = recent.filter(x => t - x < windowMs);
        if (recent.length >= max) return `too many approval requests (max ${max} per ${Math.round(windowMs / 60_000)} minutes)`;
      }
      const d = denied.get(keyOf(info));
      if (d !== undefined && t - d < deniedCooloffMs) return 'denied a moment ago; wait before asking again';
      return null;
    },
    /** Take the dialog. A local start replaces a waiting remote one; the slot object returned is this request's claim. */
    start({ remote = false, onReplaced = null } = {}) {
      if (pending?.remote && !remote) { const old = pending; pending = null; try { old.onReplaced?.(); } catch { /* already closed */ } }
      pending = { remote, onReplaced }; (remote ? recentRemote : recent).push(now());
      return pending;
    },
    /** Let the dialog opener of a waiting remote request be told when a local request takes its place. */
    whenReplaced(fn) { if (pending?.remote) pending.onReplaced = fn; },
    finish(info, approved, slot) { if (!slot || pending === slot) pending = null; if (!approved) denied.set(keyOf(info), now()); else denied.delete(keyOf(info)); }
  };
}

export const APPROVAL_ACTIONS = ['read_secret', 'add_key', 'import_keys', 'set_chain', 'create_scoped_key', 'revoke_scoped_key', 'change_cache', 'set_rotation', 'scan_folders', 'set_combo', 'change_guardrails'];

// Unique keys and the network access key are for asking models things, not for running the owner's provider account:
// only these POSTs are forwarded for them. Everything else (files, fine-tuning, organisation, stored responses, deletes)
// is for the universal key on this Mac.
const SHARED_PATHS = { openai: /^\/(chat\/completions|completions|responses|embeddings)$/, anthropic: /^\/v1\/messages(\/count_tokens)?$/,
  gemini: /^\/v1(beta|alpha)?\/models\/[^/:]+:(generateContent|streamGenerateContent|countTokens)$/ };

/** Is this a model request (a POST to chat, completions, responses, embeddings or messages)? Anything else is a probe. */
export function isModelRequest(route, method, subPath = '') {
  return method === 'POST' && !!SHARED_PATHS[route]?.test(String(subPath).split('?')[0]);
}

// Requests that write text. Only these are timed: embeddings and token counts answer a different question.
// OpenCode Go requires one stable x-opencode-session per conversation (opencode.ai/docs/console/gateways).
// Only IDs a client sends for its own conversation count; one is never invented per request.
const SESSION_HEADERS = ['x-opencode-session', 'x-claude-code-session-id', 'x-session-affinity', 'session-id'];
const APP_AGENT = `InfinityKeys/${JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8')).version}`;

const TEXT_PATHS = { openai: /^\/(chat\/completions|completions|responses)$/, anthropic: /^\/v1\/messages$/,
  gemini: /^\/v1(beta|alpha)?\/models\/[^/:]+:(generateContent|streamGenerateContent)$/ };

// What a shared (unique or network) key sees of the provider's response headers: nothing that names the owner's account.
const SHARED_RESPONSE_HEADERS = /^(content-type|cache-control|retry-after|x-ratelimit-[\w-]+|anthropic-ratelimit-[\w-]+)$/;
const sharedHeaders = (h = {}) => Object.fromEntries(Object.entries(h).filter(([k]) => SHARED_RESPONSE_HEADERS.test(k) || /^x-infinitykeys-(provider|attempts|cache)$/.test(k)));
// An encoded "." or ".." segment (..%2fadmin): refused, in case a provider decodes it.
const encodedDotSegment = (raw) => /%2f|%5c|%2e/i.test(raw) && /(^|\/|%2f|%5c)(\.|%2e){1,2}($|\/|%2f|%5c)/i.test(raw);

/**
 * The most a request could cost in USD: its size in, and the output limit it asked for. Infinity when it set no limit.
 * Used to stop several requests sent at once from each passing a budget that only one of them fits.
 */
function worstCost(list, modelOf, parsed, bytes, subPath, overrides) {
  const limits = [parsed?.max_completion_tokens, parsed?.max_tokens, parsed?.max_output_tokens, parsed?.generationConfig?.maxOutputTokens].map(Number).filter(x => x > 0);
  const copies = Math.max(1, Number(parsed?.n) || 1, Number(parsed?.best_of) || 1, Number(parsed?.generationConfig?.candidateCount) || 1);
  const out = /^\/embeddings/.test(subPath) ? 0 : limits.length ? Math.max(...limits) * copies : Infinity;
  const inp = Math.max(0, bytes - 4);   // near byte-level upper bound: tokenizers never exceed the request bytes, minus outer JSON framing
  return Math.max(0, ...list.map(c => {
    const price = priceFor(c.key.provider, modelOf(c), overrides);
    return price ? (inp * price.in + (price.out && out ? out * price.out : 0)) / 1e6 : Infinity;
  }));
}

/** The most a request may cost, for the caps: of the models it can go to, the dearest with a known price (others never count towards a cap). */
function mostItCosts(list, modelOf, parsed, bytes, subPath, overrides) {
  return Math.max(0, ...list.map(c => {
    const most = worstCost([c], modelOf, parsed, bytes, subPath, overrides);
    if (Number.isFinite(most)) return most;
    // No output limit: count a long answer, or every such request would have to run on its own.
    const guess = worstCost([c], modelOf, { max_tokens: OPEN_ENDED_TOKENS, n: parsed?.n }, bytes, subPath, overrides);
    return Number.isFinite(guess) ? guess : 0;
  }));
}
const OPEN_ENDED_TOKENS = 16_000;

/** Would what is still running take this cap past its limit? st: one entry of capStatus. */
const capFilledBy = (st, cost) => cost > 0 && ((st.dailyUsd > 0 && st.spentToday + cost >= st.dailyUsd) || (st.monthlyUsd > 0 && st.spentMonth + cost >= st.monthlyUsd));

/** A provider's short error code, when it is plainly a code and nothing secret. Never its message. */
function safeErrorCode(text, secrets = []) {
  let e; try { e = JSON.parse(String(text || '')).error; } catch { return undefined; }
  const c = e?.code || e?.type;
  if (typeof c !== 'string' || !/^[a-z][a-z0-9_.]{0,59}$/i.test(c) || /^(sk|org|proj|key)[_-]/i.test(c) || secrets.some(s => s.includes(c))) return undefined;
  return c;
}

export function createGateway({ vault, switchTracker, fetchImpl = fetch, localFetchImpl, renderSpeech = ['darwin', 'win32'].includes(process.platform) ? renderLocalSpeech : null, transcribe = process.platform === 'darwin' ? transcribeLocalWav : null, recognizeImage = process.platform === 'darwin' ? recognizeLocalImageText : null, recognizeVideo = process.platform === 'darwin' ? recognizeLocalVideoText : null, labelImage = process.platform === 'darwin' ? recognizeLocalImageLabels : null, now = () => Date.now(), approver = null, approvalTimeoutMs = 60_000, ui = null, firstByteMs = FIRST_BYTE_MS, approvalLimiter = null, use = createUse({ now }), quietMs = TOTAL_MS, capWaitMs = 30_000, clock = () => performance.now() }) {
  const limiter = approvalLimiter || createApprovalLimiter({ now });
  const cooldown = new Map();               // keyId -> until (ms)
  // Per-source bad-auth cool-off (defense in depth, F-2). Keyed by remote address.
  const authFailures = new Map();           // src -> { count, firstAt, cooldownUntil }
  const AUTH_FAIL_THRESHOLD = 10;
  const AUTH_FAIL_WINDOW_MS = 60_000;
  const AUTH_COOLDOWN_MS = 60_000;
  const stats = { started: new Date().toISOString(), requests: 0, served: 0, failovers: 0, failed: 0, cacheHits: 0, blocked: 0 };
  const legacyUniversal = new Map();
  const sanitizeLegacyLabel = (req) => {
    const header = req.headers?.['x-infinitykeys-agent'] ?? req.headers?.['user-agent'] ?? '';
    const raw = Array.isArray(header) ? header[0] : header;
    const label = String(raw || '').replace(/[^A-Za-z0-9._ \/-]/g, '').trim().slice(0, 60);
    if (!label) return 'unknown-client';
    if (/(?:^|[\s/._-])(?:ik-|sk-|gsk_|ghp_|xox[baprs]-|AKIA)[A-Za-z0-9_-]{8,}/i.test(label) || /[A-Za-z0-9_-]{32,}/.test(label)) return 'unknown-client';
    return label;
  };
  const recordLegacyUniversal = (req) => {
    const label = sanitizeLegacyLabel(req);
    const at = new Date(now()).toISOString();
    const existing = legacyUniversal.get(label);
    if (existing) { existing.count++; existing.lastSeenAt = at; return; }
    if (legacyUniversal.size >= 100) return;
    legacyUniversal.set(label, { label, count: 1, firstSeenAt: at, lastSeenAt: at });
  };
  const legacyUniversalUsage = () => ({
    retirementDate: UNIVERSAL_KEY_AGENT_RETIREMENT_DATE,
    warning: universalKeyMigrationNotice(),
    affectedIntegrations: [...legacyUniversal.values()].map(v => ({ ...v }))
  });
  const listeners = new Set();
  const testTickets = new Map();
  const clientConnections = new Map();
  const connectionFor = id => clientConnections.get(id) || vault.getSettings().agentConnections?.[id];
  // Agent Workspace (src/main/agent-workspace.js): unique key id -> the route the page picked. Its key only works while one is open.
  const workspaces = new Map();
  const warned = new Set();                 // "scope|period-id|state" already announced
  const touched = new Map();                // scoped key id -> last lastUsedAt write
  const pending = new Map();                // budgeted unique key id -> Set of { cost } for requests still running
  const running = new Set();                // { cost, keyId, keyCost } of every request under way: spending is only known when one ends
  const waiting = new Set();                // requests waiting for one of those to end
  const lastHoneyAlert = new Map();         // honey token id -> last alert time (throttled)
  const rate = new Map();                   // keyId -> last rate-limit headers seen
  const comboState = createComboState();    // combo strategies: turns, decks, last good target, timings
  const switches = switchTracker || createSwitchTracker({ now });  // conversations that moved to another key or model (cache-switch.js)
  const resilience = createResilience({ now });   // provider circuit breaker + per-model lockout (breaker.js)
  let servers = [];                         // [{ host, server }]; 127.0.0.1 first
  let server = null;                        // the loopback server

  function log(event) {
    const e = safeLogEvent({ at: new Date().toISOString(), ...event });
    try {
      fs.appendFileSync(gatewayLogFile(), JSON.stringify(e) + '\n', { mode: 0o600 });
      const st = fs.statSync(gatewayLogFile());
      if (st.size > LOG_MAX_BYTES) {             // keep the log small
        const keep = fs.readFileSync(gatewayLogFile(), 'utf8').split('\n').slice(-LOG_MAX_ENTRIES).join('\n');
        fs.writeFileSync(gatewayLogFile(), keep, { mode: 0o600 });
      }
    } catch {}
    for (const fn of listeners) { try { fn(e); } catch {} }
  }

  function presentedToken(req) {
    const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    return bearer || String(req.headers['x-api-key'] || req.headers['x-goog-api-key'] || '').trim();
  }

  /** master | scoped principal | { error } */
  function authenticate(req, data, remote = false) {
    const token = presentedToken(req);
    if (!token) return { error: 'missing' };
    if (safeEqual(token, data.settings.universalKey)) return remote ? { error: 'local_only' } : MASTER;
    const extra = (data.universals || []).find(u => u.key && safeEqual(token, u.key));
    if (extra) return remote ? { error: 'local_only' } : { agent: `universal-${extra.slot}`, agentLabel: extra.name || `Universal key ${extra.slot}`, scoped: null, master: true, slot: extra.slot };
    const nw = data.settings.network || {};
    if (nw.enabled && nw.accessKey && safeEqual(token, nw.accessKey)) return NETWORK;
    const sk = vault.matchScopedToken(token, data);
    if (!sk) {
      // Honey tokens are checked only after real keys fail to match: a canary is never a valid key.
      const honey = vault.matchHoneyToken ? vault.matchHoneyToken(token, data) : null;
      if (honey) return { honey };
      return { error: 'bad' };
    }
    if (sk.revokedAt) return { error: 'revoked', label: sk.label };
    if (sk.expiresAt && Date.parse(sk.expiresAt) <= now()) return { error: 'expired', label: sk.label };
    return { agent: sk.id, agentLabel: sk.label, scoped: sk };
  }

  /** Re-check a request's key against the current vault after waiting for its body or a dispatch slot. */
  function revalidatePrincipal(req, principal) {
    const fresh = vault.read();
    const current = authenticate(req, fresh, !isLoopbackAddress(req.socket.remoteAddress));
    if (current.error || current.honey) {
      const message = current.error === 'revoked' ? `Unique key "${current.label}" was revoked.`
        : current.error === 'expired' ? `Unique key "${current.label}" has expired.`
        : 'This key is no longer valid.';
      return { status: 401, type: 'infinitykeys_auth', message };
    }
    if (principal.scoped) {
      if (!current.scoped || current.scoped.id !== principal.scoped.id) return { status: 401, type: 'infinitykeys_auth', message: 'This key is no longer valid.' };
      const authFields = ['providers', 'models', 'budgetUsd', 'budgetPeriod', 'tier', 'client', 'kind', 'allowLocalWorkflows', 'revokedAt', 'expiresAt'];
      if (authFields.some(f => JSON.stringify(principal.scoped[f] ?? null) !== JSON.stringify(current.scoped[f] ?? null))) {
        return { status: 403, type: 'infinitykeys_scope', message: `Unique key "${current.scoped.label}" changed while the request was waiting. Try again.` };
      }
    } else if (principal.master) {
      if (!current.master || (current.slot ?? 1) !== (principal.slot ?? 1)) return { status: 401, type: 'infinitykeys_auth', message: 'This key is no longer valid.' };
    } else if (principal.agent === 'network') {
      if (current.master || current.agent !== 'network') return { status: 401, type: 'infinitykeys_auth', message: 'This key is no longer valid.' };
    }
    return null;
  }

  /** Fraction of the rate limit left, from fresh headers only (null = unknown or stale). */
  function room(keyId, t) {
    const r = rate.get(keyId);
    if (!r) return null;
    if (r.resetAt ? r.resetAt <= t : t - r.seenAt > 60_000) return null;
    if (r.remaining <= 0) return 0;
    return r.limit ? r.remaining / r.limit : null;
  }

  /**
   * Healthy keys with room, then nearly rate-limited ones, then cooling down (the key, its provider's circuit, or this
   * key + model locked out), then marked invalid (last resort). modelOf gives the model each candidate would be sent with.
   */
  function order(list, settings = {}, modelOf = (c) => c.model) {
    const t = now();
    const bad = list.filter(c => c.key.status?.state === 'invalid');
    const ok = list.filter(c => c.key.status?.state !== 'invalid');
    const resting = (c) => cooldown.get(c.key.id) > t || resilience.isOpen(c.key) || resilience.isLocked(c.key, modelOf(c));
    const cooling = ok.filter(resting);
    const ready = ok.filter(c => !resting(c));
    const low = (c) => { const f = room(c.key.id, t); return f != null && f < LOW_ROOM; };
    let roomy = ready.filter(c => !low(c));
    if (settings.gateway?.spreadLoad) {
      const f = (c) => room(c.key.id, t) ?? 1;
      roomy = roomy.map((c, i) => ({ c, i })).sort((a, b) => f(b.c) - f(a.c) || a.i - b.i).map(x => x.c);
    }
    return [...roomy, ...ready.filter(low), ...cooling, ...bad];
  }

  function candidates(data, route, dsh = false) {
    // Retired keys (superseded / revoked in the register) are never sent upstream. Neither is a token stored as an API key.
    const sendable = (k) => !isRetired(k) && !isTokenKey(k) && !isDirectNonChatCredential(k);
    const byId = new Map(data.keys.filter(sendable).map(k => [k.id, k]));
    if (route === 'anthropic' && dsh) {
      // DeepSeek Harness speaks DeepSeek's dialect of the Messages API: DeepSeek keys get it as sent (on DeepSeek's
      // Anthropic endpoint), every other chain key translated. Anthropic's own API would refuse the dialect.
      const chainModel = new Map(data.chain.map(c => [c.keyId, c.model]));
      const inChain = data.chain.map(c => byId.get(c.keyId)).filter(k => k && getProvider(k.provider)?.anthropicBaseUrl);
      const rest = data.keys.filter(k => !data.chainOnly && sendable(k) && getProvider(k.provider)?.anthropicBaseUrl && !inChain.includes(k));
      const native = [...new Set([...inChain, ...rest])];
      return [...native.map(k => ({ key: k, model: chainModel.get(k.id) || '', dshNative: true })),
        ...translatedFrom(data.chain.map(c => ({ key: byId.get(c.keyId), model: c.model })), native, 'deepseek')];
    }
    if (route === 'anthropic') {
      const inChain = data.chain.map(c => byId.get(c.keyId)).filter(k => k && getProvider(k.provider)?.anthropic);
      const rest = data.keys.filter(k => !data.chainOnly && sendable(k) && getProvider(k.provider)?.anthropic && !inChain.includes(k));
      const native = [...inChain, ...rest];
      // Then every other key in the fallback chain, translated: an Anthropic client can be served by any OpenAI-compatible key.
      return [...native.map(k => ({ key: k, model: '' })), ...translatedFrom(data.chain.map(c => ({ key: byId.get(c.keyId), model: c.model })), native)];
    }
    if (route === 'gemini') {
      // Google keys get the Gemini request as sent (chain first, then the rest); every other chain key gets it translated.
      const chainModel = new Map(data.chain.map(c => [c.keyId, c.model]));
      const inChain = data.chain.map(c => byId.get(c.keyId)).filter(k => k && getProvider(k.provider)?.gemini);
      const rest = data.keys.filter(k => !data.chainOnly && sendable(k) && getProvider(k.provider)?.gemini && !inChain.includes(k));
      const native = [...new Set([...inChain, ...rest])];
      return [...native.map(k => ({ key: k, model: chainModel.get(k.id) || '' })), ...translatedFrom(data.chain.map(c => ({ key: byId.get(c.keyId), model: c.model })), native, route)];
    }
    return data.chain.map(c => ({ key: byId.get(c.keyId), model: c.model })).filter(c => c.key);
  }

  /** Chain or alias candidates that an Anthropic (or Gemini) request can reach through translation (not that API's own keys). */
  function translatedFrom(list, native = [], route = 'anthropic') {
    const nat = new Set(native.map(k => k.id));
    const own = (k) => !!getProvider(k.provider)?.[route === 'gemini' ? 'gemini' : route === 'deepseek' ? 'anthropicBaseUrl' : 'anthropic'];
    return list.filter(c => c.key && !nat.has(c.key.id) && !own(c.key) && (c.key.baseUrl || getProvider(c.key.provider)?.openaiBaseUrl))
      .map(c => ({ ...c, translate: true }));
  }

  /**
   * The Agent Workspace's candidates for the goal picked on the page, on whichever API its harness speaks.
   * 'auto' is the fallback chain, 'balanced' the chain in the order given, 'best' / 'fast' / 'cheap' the smart-routing
   * aliases, 'model' one key and model (plus other chained keys with that same model): it is never swapped for another.
   * 'local' is the ik:uncensored models on this computer, and only those: the chain is never added to it.
   */
  function workspaceCandidates(pick, data, route) {
    const openai = c => !!(c.key.baseUrl || getProvider(c.key.provider)?.openaiBaseUrl);
    if (pick.mode === 'local') return localTargets(data, { ...pick, gatewayPort: server?.address()?.port }).map(c => (route === 'openai' ? c : { ...c, translate: true }));
    const byId = new Map(data.keys.filter(k => !isRetired(k) && !isTokenKey(k) && !isDirectNonChatCredential(k)).map(k => [k.id, k]));
    const chain = data.chain.map(c => ({ key: byId.get(c.keyId), model: c.model })).filter(c => c.key)
      .map(c => ({ ...c, model: c.model || getProvider(c.key.provider)?.defaultModel || '' }));
    let list = chain;
    if (pick.mode === 'balanced') {
      const at = c => { const i = (pick.order || []).indexOf(c.key.id); return i < 0 ? Infinity : i; };
      list = chain.map((c, i) => ({ c, i })).sort((a, b) => (at(a.c) - at(b.c)) || a.i - b.i).map(x => x.c);
    } else if (['best', 'fast', 'cheap'].includes(pick.mode)) list = resolveAlias(`ik:${pick.mode}`, data, data.settings.pricingOverrides);
    else if (pick.mode === 'model') list = [...(chain.some(c => c.key.id === pick.keyId) ? [{ key: byId.get(pick.keyId), model: pick.model }] : []), ...chain.filter(c => c.key.id !== pick.keyId && c.model === pick.model)];
    else if (pick.mode !== 'auto') list = [];
    if (route === 'openai') return list.filter(openai);
    return list.flatMap(c => (getProvider(c.key.provider)?.anthropicBaseUrl ? [{ ...c, dshNative: true }] : openai(c) ? [{ ...c, translate: true }] : []));
  }

  function upstreamFor(route, cand, subPath, clientHeaders) {
    const k = cand.key;
    const provider = getProvider(k.provider) || {};
    if (!keyDestinationConfirmed(k, provider)) return null;
    const headers = { 'Content-Type': clientHeaders['content-type'] || 'application/json', Accept: clientHeaders.accept || '*/*' };
    if (route === 'anthropic') {
      headers['x-api-key'] = k.secret;
      headers['anthropic-version'] = clientHeaders['anthropic-version'] || '2023-06-01';
      if (clientHeaders['anthropic-beta']) headers['anthropic-beta'] = clientHeaders['anthropic-beta'];
      // A DeepSeek key's own base URL is its OpenAI-compatible one; its Anthropic endpoint comes from the catalog.
      const url = `${(cand.dshNative ? provider.anthropicBaseUrl : k.baseUrl || ANTHROPIC_BASE).replace(/\/$/, '')}${subPath}`;
      return secretSafeUrl(url).ok ? { url, headers } : null;
    }
    if (route === 'gemini') {
      headers['x-goog-api-key'] = k.secret;
      // A Google key's own base URL points at its OpenAI-compatible endpoint; the native API sits above it.
      const base = (k.baseUrl ? k.baseUrl.replace(/\/+$/, '').replace(/(\/v1(beta|alpha)?)?\/openai$/, '') : provider.gemini || GEMINI_BASE).replace(/\/$/, '');
      const url = `${base}${withoutKeyParam(subPath)}`;
      return secretSafeUrl(url).ok ? { url, headers } : null;
    }
    const base = (k.baseUrl || provider.openaiBaseUrl || '').replace(/\/$/, '');
    if (!base) return null;
    headers.Authorization = `Bearer ${k.secret}`;
    if (k.provider === 'openrouter') { headers['HTTP-Referer'] = 'http://localhost'; headers['X-Title'] = 'InfinityKeys'; }
    const url = `${base}${subPath}`;
    return secretSafeUrl(url).ok ? { url, headers } : null;
  }

  /** Save a key's state when it changed. Each save encrypts the whole vault, so a key that stays limited is saved once a minute at most. */
  function saveState(key, next) {
    const old = key.status || {}; const age = Date.now() - Date.parse(old.checkedAt);
    if (old.state === next.state && old.message === next.message && (old.httpStatus ?? null) === (next.httpStatus ?? null) && age >= 0 && age < 60_000) return;
    vault.setStatus(key.id, { ...next, checkedAt: new Date().toISOString() });
  }

  function penalize(cand, status, retryAfter, text = '', model = '') {
    const t = now();
    const kind = status ? classifyFailure(status, text) : 'server';
    if (kind === 'server') {
      const r = resilience.failure(cand.key);
      if (r.opened) log({ type: 'circuit_open', provider: cand.key.provider, seconds: r.seconds });
    }
    // The provider refused this model (doesn't exist, retired, or this account can't use it): that key + model steps
    // back, and the key stays healthy for its other models. A 403 about the model is not a bad key.
    if (status && kind !== 'no_credits' && modelUnavailable(status, text)) {
      if (resilience.lockModel(cand.key, model, status)) log({ type: 'model_locked', key: cand.key.name, provider: cand.key.provider, model, minutes: 15 });
      return;
    }
    if (kind === 'no_credits') {
      const secs = Number(retryAfter) > 0 ? Math.min(Number(retryAfter), 3600) : 600;
      cooldown.set(cand.key.id, t + secs * 1000);
      saveState(cand.key, { state: 'no_credits', httpStatus: status, message: 'Out of credits or quota (seen by gateway)' });
      return;
    }
    if (kind === 'request') return;   // the request doesn't fit this provider; the key itself is fine
    if (kind === 'auth') {
      saveState(cand.key, { state: 'invalid', httpStatus: status, message: 'Rejected during a gateway request' });
    } else if (status === 429) {
      const secs = Number(retryAfter) > 0 ? Math.min(Number(retryAfter), 3600) : 60;
      cooldown.set(cand.key.id, t + secs * 1000);
      saveState(cand.key, { state: 'rate_limited', httpStatus: status, message: 'Rate-limited (seen by gateway)' });
    } else {
      const secs = Number(retryAfter) > 0 ? Math.min(Number(retryAfter), 3600) : 15;
      cooldown.set(cand.key.id, t + secs * 1000);
      saveState(cand.key, { state: 'provider_down', httpStatus: status || null, message: status ? `Provider error ${status}` : 'Provider unreachable (seen by gateway)' });
    }
  }

  /** Announce cap / budget thresholds once per period and state. */
  function announce(settings, principal, keyId) {
    try {
      const cs = capStatus(settings.caps);
      const day = new Date(now()).toLocaleDateString('en-CA');
      const consider = (scope, label, st) => {
        if (!st || st.state === 'ok' || !st.trigger) return;
        const pid = st.trigger.period === 'daily' ? day : day.slice(0, 7);
        const tag = `${scope}|${st.trigger.period}|${pid}|${st.state}`;
        if (warned.has(tag)) return;
        warned.add(tag);
        log({ type: st.state === 'over' ? 'cap_reached' : 'cap_warning', scope, label, period: st.trigger.period,
          spent: Number(st.trigger.spent.toFixed(4)), cap: st.trigger.cap, action: cs.action });
      };
      consider('global', 'All keys', cs.global);
      if (keyId && cs.keys[keyId]) consider(`key:${keyId}`, vault.read().keys.find(k => k.id === keyId)?.name || keyId, cs.keys[keyId]);
      const sk = principal.scoped;
      if (sk?.budgetUsd > 0) {
        const s = spent({ agent: sk.id }, sk.budgetPeriod === 'total' ? 'all' : sk.budgetPeriod === 'daily' ? 'today' : 'month');
        const pct = (settings.caps?.warnAtPct ?? 80) / 100;
        const state = s >= sk.budgetUsd ? 'over' : s >= sk.budgetUsd * pct ? 'warn' : 'ok';
        const tag = `agent:${sk.id}|${sk.budgetPeriod}|${sk.budgetPeriod === 'daily' ? day : sk.budgetPeriod === 'monthly' ? day.slice(0, 7) : 'all'}|${state}`;
        if (state !== 'ok' && !warned.has(tag)) {
          warned.add(tag);
          log({ type: state === 'over' ? 'budget_reached' : 'budget_warning', scope: `agent:${sk.id}`, label: sk.label, period: sk.budgetPeriod, spent: Number(s.toFixed(4)), cap: sk.budgetUsd });
        }
      }
    } catch {}
  }

  /** Did this answer move its conversation to another key or model? Only for the log, so it never gets in the way of recording what was spent. */
  function switchOf(turn) { try { return switches.observe(turn); } catch { return null; } }

  function meter({ principal, cand, route, subPath, status, ok, usage, model, asked = model, cached = false, attempts = [], latencyMs, settings, timing, cachedProvider, turn = null, costOverride = null }) {
    const tokensIn = usage?.tokensIn || 0; const tokensOut = usage?.tokensOut || 0;
    const provider = cand?.key.provider || cachedProvider || null;
    const promptCache = { ...(usage?.cacheRead != null ? { cacheRead: usage.cacheRead } : {}), ...(usage?.cacheWrite != null ? { cacheWrite: usage.cacheWrite } : {}) };
    // A reply may name a model with no known price. It is then charged as the model that was asked for, or it would never count towards a budget.
    const priced = m => estimateCost({ provider, model: m, tokensIn, tokensOut, ...promptCache }, settings.pricingOverrides);
    const cost = cached ? 0 : costOverride != null ? costOverride : (ok && cand ? priced(model) ?? priced(asked) : 0);
    // Savings: a cache hit saves what the provider would have charged; a free-tier answer saves the model's list price.
    const savedCache = cached && ok && provider ? estimateCost({ provider, model, tokensIn, tokensOut, ...promptCache }, settings.pricingOverrides) || 0 : 0;
    const savedFree = !cached && ok && cost === 0 && provider && tokensIn + tokensOut ? listPriceCost({ model, tokensIn, tokensOut }) || 0 : 0;
    // What the prompt cache did, and what moving this conversation here cost. A cost that isn't known is null, never 0.
    // An answer from InfinityKeys' own cache read nothing at the provider.
    const cacheLog = cached ? {} : { ...(usage?.cacheRead != null ? { promptCacheRead: usage.cacheRead } : {}), ...(usage?.cacheWrite != null ? { promptCacheWrite: usage.cacheWrite } : {}) };
    const extra = turn?.switched ? rebuildCost({ provider, model, rebuilt: turn.rebuilt, tokensIn, ...promptCache }, settings.pricingOverrides) : null;
    const moved = turn?.switched ? { switched: turn.switched, rebuiltTokens: turn.rebuilt, rebuildCost: extra } : {};
    const entry = { keyId: cand?.key.id || null, keyName: cand?.key.name || null, provider, model: model || null,
      agent: principal.agent, tokensIn, tokensOut, cost: cost == null ? null : cost, ok, cached, savedCache, savedFree, ...cacheLog, ...moved,
      ...(timing ? { firstByteMs: timing.firstByteMs, totalMs: timing.totalMs } : {}) };
    if (principal.scoped) entry.scoped = true;   // measured for that member too
    if (principal.testPrompt) entry.testPrompt = true;
    try { recordUsage(entry); } catch {}
    appendAudit({ event: 'request', agent: principal.agent, agentLabel: principal.agentLabel, keyId: entry.keyId, keyName: entry.keyName,
      provider: entry.provider, model: entry.model, route, path: subPath.split('?')[0], status, ok, tokensIn, tokensOut, ...cacheLog,
      ...(turn ? { run: turn.run } : {}), ...moved, ...(turn?.switched ? { switchFrom: turn.from, rebuildCost: extra == null ? null : Number(extra.toFixed(6)) } : {}),
      ...(principal.testPrompt ? { testPrompt: true } : {}), cost: entry.cost == null ? null : Number(entry.cost.toFixed(6)), priced: entry.cost != null, estimated: !!usage?.estimated, cached,
      latencyMs, attempts: attempts.map(a => ({ key: a.key, provider: a.provider, status: a.status ?? a.error })) });
    if (principal.scoped) {
      const last = touched.get(principal.scoped.id) || 0;
      if (now() - last > 60_000) { touched.set(principal.scoped.id, now()); vault.touchScopedKey(principal.scoped.id); }
    }
    if (principal.onUsage) { try { principal.onUsage({ keyId: entry.keyId, cached, provider, model: entry.model, tokensIn, tokensOut, ...promptCache, cost: cost ?? null, estimated: !!usage?.estimated, firstMs: timing?.firstByteMs ?? null, totalMs: timing?.totalMs ?? null }); } catch {} }
    if (ok && !cached) announce(settings, principal, entry.keyId);
  }

  /**
   * Wait for a running request to end. false: too long, or the client left. Look again afterwards, and take the room in the
   * same step: several waiting requests wake up together, and the first ones may fill it again.
   */
  async function requestEnds(res, until) {
    const left = until - Date.now();
    if (left <= 0 || res.destroyed) return false;
    await new Promise(resolve => {
      const go = () => { clearTimeout(timer); waiting.delete(go); res.off('close', go); resolve(); };
      const timer = setTimeout(go, left);
      waiting.add(go); res.once('close', go);
    });
    return !res.destroyed;
  }
  const costOf = (field, pick = () => true) => { let n = 0; for (const r of running) if (pick(r)) n += r[field]; return n; };

  async function forward(req, res, route, subPath, principal, data, { dsh = false, pinnedTest = null } = {}) {
    stats.requests++;
    const t0 = now();
    const settings = data.settings;
    const sk = principal.scoped;
    const deny = (status, type, message, extra = {}) => {
      stats.blocked++;
      appendAudit({ event: 'blocked', agent: principal.agent, agentLabel: principal.agentLabel, route, path: subPath.split('?')[0], status, ok: false, reason: type });
      log({ type, route, path: subPath, agent: principal.agentLabel, ...extra });
      return json(res, status, { error: { type, message } });
    };

    const ws = sk ? workspaces.get(sk.id) || null : null;
    if (sk?.client === 'agent-workspace' && (!ws || !isLoopbackAddress(req.socket.remoteAddress) || !(route === 'openai' || dsh))) {
      return deny(403, 'infinitykeys_workspace_closed', 'This key belongs to the Agent Workspace and only works while InfinityKeys is running a chat with it.');
    }

    if (ws?.onUsage) principal = { ...principal, onUsage: ws.onUsage };
    if (!METHODS.has(req.method)) {
      res.setHeader('Allow', [...METHODS].join(', '));
      return deny(405, 'infinitykeys_method', `The gateway does not take ${req.method} requests.`);
    }
    const raw = req.method === 'GET' || req.method === 'HEAD' ? null : await readBody(req);   // neither can carry a body to a provider
    const staleAfterBody = revalidatePrincipal(req, principal);
    if (staleAfterBody) return deny(staleAfterBody.status, staleAfterBody.type, staleAfterBody.message);
    let parsed = null;
    if (raw && raw.length) { try { parsed = JSON.parse(raw.toString('utf8')); } catch {} }
    // Shared (unique or network) keys: listed endpoints only, a JSON object body only, so what is checked is what is sent.
    const shared = !principal.master;
    if (shared) {
      if (req.method !== 'POST' || !SHARED_PATHS[route].test(subPath.split('?')[0])) {
        return deny(403, 'infinitykeys_endpoint', 'This key may only send chat, completion, response, embedding and message requests. Use the universal key on the Mac for anything else.');
      }
      if (route === 'openai' && subPath.split('?')[0] === '/responses' && (parsed?.previous_response_id != null || parsed?.conversation != null)) {
        return deny(403, 'infinitykeys_endpoint', 'Stored Responses requests are only for the universal key on this Mac.');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || (parsed.model != null && typeof parsed.model !== 'string')) {
        return deny(400, 'infinitykeys_body', 'Send the request as a plain JSON object (UTF-8, no byte-order mark) with the model as text.');
      }
    }
    const broken = parsed && typeof parsed === 'object' ? brokenShape(parsed) : '';
    if (broken) return deny(400, 'infinitykeys_body', broken);
    // Guardrails: secrets, personal info and prompt injection in what is about to leave the Mac. The log gets counts only.
    let rewritten = false;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const g = applyGuardrails(parsed, settings.guardrails, { secrets: vaultSecrets(data) });
      if (g.counts.secrets || g.counts.pii || g.counts.injection) {
        stats.guarded = (stats.guarded || 0) + 1;
        if (g.blocked) return deny(400, 'infinitykeys_guardrail', blockMessage(g.blocked), { kind: g.blocked, ...g.counts });
        log({ type: 'guardrail', route, path: subPath, agent: principal.agentLabel, action: g.changed ? 'redacted' : 'logged', ...g.counts });
        if (g.changed) { parsed = g.body; rewritten = true; }
      }
    }
    let wsNeeds = null;
    if (ws) {
      // The page chooses the model, never the harness, and the model only sees the tools InfinityKeys runs itself.
      parsed = { ...parsed, model: 'auto' }; rewritten = true;
      if (Array.isArray(parsed.tools) && ws.allowTool) {
        parsed.tools = parsed.tools.filter(t => ws.allowTool(t?.function?.name || t?.name || ''));
        if (!parsed.tools.length) { delete parsed.tools; delete parsed.tool_choice; }
      }
      const images = /"type":"(image|image_url|input_image)"/.test(JSON.stringify(parsed.messages || []));
      const { max_tokens: _a, max_completion_tokens: _b, max_output_tokens: _c, ...prompt } = parsed;
      wsNeeds = { tools: !!parsed.tools?.length, images, context: images ? 0 : contextRequirement(prompt) };
    }
    // Gemini names the model and streaming in the path, not the body.
    const gem = route === 'gemini' ? parseGeminiPath(subPath) : null;
    const requested = gem ? gem.model : parsed?.model || '';
    const wantStream = gem ? gem.stream : !!parsed?.stream;
    const gemSse = !!(gem?.stream && gem.sse);   // streamed as events; a stream without alt=sse is one JSON array
    // A tier key's "auto" (or no model) goes through its tier's smart-routing alias.
    const tierAlias = !ws && sk?.tier && (!requested || requested === 'auto') ? TIERS[sk.tier]?.alias || null : null;
    const alias = tierAlias || (isAlias(requested) ? requested.toLowerCase() : null);
    if (alias && !ALIASES.includes(alias)) return json(res, 400, { error: { type: 'infinitykeys_alias', message: `Unknown alias ${requested}. Use ${ALIASES.join(', ')}.` } });
    if (alias === EXPLICIT_ALIAS && !isModelRequest(route, req.method, subPath)) {
      return deny(403, 'infinitykeys_endpoint', 'ik:uncensored is only for model requests.');
    }
    // A combo name sent as the model: its targets, in the order its strategy picks.
    const combo = !alias && requested && requested !== 'auto' ? findCombo(settings.combos, requested) : null;

    // Scoped-key limits
    if (sk) {
      if (sk.budgetUsd > 0) {
        const s = spent({ agent: sk.id }, sk.budgetPeriod === 'total' ? 'all' : sk.budgetPeriod === 'daily' ? 'today' : 'month');
        if (s >= sk.budgetUsd) return deny(429, 'infinitykeys_budget', `Unique key "${sk.label}" has used its ${sk.budgetPeriod} budget ($${sk.budgetUsd}).`);
      }
      if (requested && requested !== 'auto' && !alias && !combo && !modelAllowed(sk.models, requested)) {
        return deny(403, 'infinitykeys_scope', `Unique key "${sk.label}" may not use model ${requested}.`);
      }
    }

    // Spend caps
    let caps = capStatus(settings.caps);
    // Requests under way count with the most they may cost. When they could use up what is left, this one waits for
    // one of them to end: most cost far less than they might.
    const roomUntil = Date.now() + capWaitMs; let crowded = false;
    if (caps.global.state !== 'over' && ws?.mode !== 'local') {
      const full = () => { caps = capStatus(settings.caps); return caps.global.state !== 'over' && capFilledBy(caps.global, costOf('cost')); };
      while ((crowded = full()) && await requestEnds(res, roomUntil));
      if (res.destroyed) return;
    }
    let freeOnly = false;
    if (crowded && caps.action === 'block') {
      res.setHeader('Retry-After', '5');
      return deny(429, 'infinitykeys_cap_busy', 'Other requests are running that could use up the rest of your usage cap. Retry when they finish, or raise the cap in InfinityKeys → Usage.');
    }
    if (crowded) freeOnly = true;
    if (caps.global.state === 'over') {
      if (caps.action === 'block') return deny(429, 'infinitykeys_cap', `Usage cap reached ($${caps.global.trigger.cap} ${caps.global.trigger.period}). Raise it in InfinityKeys → Usage.`);
      freeOnly = true;
    }
    if (res.destroyed) return;
    const staleAfterCapWait = revalidatePrincipal(req, principal);
    if (staleAfterCapWait) return deny(staleAfterCapWait.status, staleAfterCapWait.type, staleAfterCapWait.message);

    // Candidates
    let anthropicModel = null;
    let list;
    if (pinnedTest) list = data.keys.filter(k => k.id === pinnedTest.keyId && !isRetired(k) && !isTokenKey(k) && !isDirectNonChatCredential(k) && canTestPrompt(k)).map(key => ({ key, model: pinnedTest.model }));
    else if (ws) list = workspaceCandidates(ws, data, route);
    else if (combo) list = comboState.order(combo, comboCandidates(combo, data, dsh ? 'deepseek' : route), { overrides: settings.pricingOverrides });
    else if (alias === EXPLICIT_ALIAS) {
      // Translate exclusively through the explicitly selected OpenAI-compatible targets.
      // Do not prepend native providers or borrow the ordinary fallback chain.
      list = resolveAlias(alias, data).map(c => route === 'openai' ? c : { ...c, translate: true });
    }
    else if (route === 'openai' && alias) list = resolveAlias(alias, data, settings.pricingOverrides);
    else {
      list = candidates(data, route, dsh);
      if (route === 'anthropic' && dsh && alias) {
        // ik:free is an explicit request, not permission to prepend native DeepSeek or use a priced override.
        const native = alias === 'ik:free' ? [] : list.filter(c => c.dshNative);
        const routes = resolveAlias(alias, data, settings.pricingOverrides);
        const eligible = alias === 'ik:free'
          ? routes.filter(c => isFree(c.key.provider, c.model) && isFree(c.key.provider, c.model, settings.pricingOverrides))
          : routes;
        list = [...native, ...translatedFrom(eligible, native.map(c => c.key), 'deepseek')];
      } else if (route === 'anthropic' && alias) {
        // Anthropic keys with the alias's Anthropic model (when one is set), then the alias's own keys, translated.
        anthropicModel = anthropicModelFor(alias, settings);
        const native = anthropicModel ? list.filter(c => !c.translate) : [];
        list = [...native, ...translatedFrom(resolveAlias(alias, data, settings.pricingOverrides), native.map(c => c.key))];
        if (!list.length && !anthropicModel) return json(res, 400, { error: { type: 'infinitykeys_alias', message: `${requested} has no Anthropic model and no keys. Set one in InfinityKeys → Universal Key → Smart routing.` } });
      } else if (route === 'gemini' && alias) {
        // The alias's own keys: Google ones natively with the alias's model, the rest translated.
        const aliasList = resolveAlias(alias, data, settings.pricingOverrides);
        const native = aliasList.filter(c => getProvider(c.key.provider)?.gemini).map(c => ({ ...c, nativeModel: c.model || getProvider(c.key.provider)?.defaultModel }));
        list = [...native, ...translatedFrom(aliasList, native.map(c => c.key), route)];
      }
    }
    const effModel = (c) => (c.translate ? (c.model || getProvider(c.key.provider)?.defaultModel || requested)
      // DeepSeek Harness names DeepSeek models (deepseek-v4-pro…); anything else (auto, an alias, a combo) uses the key's model.
      : c.dshNative ? (/^deepseek-/i.test(requested) && !combo ? requested : c.model || getProvider(c.key.provider)?.defaultModel || requested)
      : route === 'anthropic' ? (c.nativeModel || anthropicModel || requested)
      : route === 'gemini' ? (c.nativeModel || (requested && requested !== 'auto' && !alias && !combo ? requested : c.model || getProvider(c.key.provider)?.defaultModel || ''))
      : (alias || combo) ? c.model : (c.model || (requested && requested !== 'auto' ? requested : '') || getProvider(c.key.provider)?.defaultModel || ''));
    const before = list.length;
    const atHome = ws?.mode === 'local';   // picked by the owner, runs on this computer and costs nothing, so chain, price and budget rules don't apply
    // A shared key only reaches keys the owner put in the fallback chain, or of a provider that unique key is limited to.
    // Smart-routing aliases and /anthropic would otherwise use any saved key.
    if (shared && !atHome) {
      const chained = new Set(data.chain.map(c => c.keyId));
      list = list.filter(c => chained.has(c.key.id) || sk?.providers?.includes(c.key.provider));
    }
    if (sk?.providers?.length) list = list.filter(c => sk.providers.includes(c.key.provider));
    if (sk?.models?.length) list = list.filter(c => modelAllowed(sk.models, effModel(c)));
    // Tier keys reach only models whose price label the tier allows (a $0 override never counts as free).
    if (sk?.tier && !atHome && list.length) {
      const name = { free: 'Free', cheap: 'Cheap', paid: 'Paid' }[sk.tier];
      const allowed = name ? list.filter(c => tierAllows(sk.tier, tierClass(c.key.provider, effModel(c), settings.pricingOverrides))) : [];
      if (!allowed.length) return deny(403, 'infinitykeys_tier', `${name || 'Tier'} key "${sk.label}" has no ${(name || 'allowed').toLowerCase()} model for this request.`);
      list = allowed;
    }
    // The client's ID is keyed and hashed, so it never leaves this computer and two unique keys never share one.
    const conversation = ws?.session || SESSION_HEADERS.map(h => req.headers[h]).find(x => typeof x === 'string' && x && x.length <= 512) || (pinnedTest ? crypto.randomUUID() : '');
    const goSession = conversation ? `ses_${crypto.createHmac('sha256', settings.universalKey).update(JSON.stringify([principal.agent, conversation])).digest('hex')}` : '';
    if (!goSession && req.method === 'POST' && TEXT_PATHS[route]?.test(subPath.split('?')[0]) && list.some(c => c.key.provider === 'opencode-go')) {
      list = list.filter(c => c.key.provider !== 'opencode-go');
      if (!list.length) return deny(400, 'infinitykeys_session', 'OpenCode Go needs a conversation ID. Send one x-opencode-session header per conversation.');
    }
    list = list.filter(c => caps.keys[c.key.id]?.state !== 'over');
    // A budget can only be enforced when the price is known.
    if (sk?.budgetUsd > 0 && !atHome && list.length) {
      list = list.filter(c => priceFor(c.key.provider, effModel(c), settings.pricingOverrides));
      if (!list.length) return deny(403, 'infinitykeys_budget_unpriced', `No price is known for this model, so unique key "${sk.label}" (which has a budget) can't use it. Pick a priced model, or add its price in InfinityKeys → Usage.`);
    }
    if (freeOnly && !atHome) list = list.filter(c => isFree(c.key.provider, effModel(c), settings.pricingOverrides));
    // Agent Workspace: skip models known to lack what this request needs. Unknown stays in, so nothing is ruled out by a gap in the catalog.
    if (ws?.capabilities && list.length) {
      const lacks = new Set();
      const fits = list.filter(c => {
        const can = ws.capabilities(c.key.provider, effModel(c), c.key) || {};
        const why = wsNeeds.tools && can.tools === false ? 'tools' : wsNeeds.images && can.images === false ? 'images' : can.context > 0 && wsNeeds.context > can.context ? 'context' : '';
        if (why) lacks.add(why);
        return !why;
      });
      if (!fits.length) return deny(400, 'infinitykeys_capability', lacks.has('images') ? 'None of the models you can use here reads pictures.'
        : lacks.has('tools') ? 'None of the models you can use here supports tools.' : 'This chat is too long for the models you can use here. Start a new chat.', { kind: [...lacks].join(',') });
      list = fits;
    }
    // Size screening is opt-in. Check only already-authorized and priced candidates, before cache and dispatch.
    const contextFit = combo?.strategy === 'context-fit';
    if (contextFit && list.length) {
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return deny(400, 'infinitykeys_body', 'Context fit needs a JSON object request.');
      const required = contextRequirement(parsed);
      list = list.filter(c => Number.isSafeInteger(c.contextTokens) && c.contextTokens >= required);
      if (!list.length) return deny(400, 'infinitykeys_context_window',
        `No eligible model in this combo fits the estimated ${required} tokens. Shorten the request, lower its output limit, or choose a combo with a larger context window.`);
    }
    list = order(list, settings, effModel);
    const down = list.filter(c => serverDown(c.key));
    if (down.length) {
      list = list.filter(c => !serverDown(c.key));
      if (!list.length) {
        const k = down[0].key;
        // A shared key is never told the names of saved keys.
        return deny(503, 'infinitykeys_server_stopped', `${shared ? 'Your server is stopped' : `${k.name} is ${k.server.state}`}. Press Start in InfinityKeys.`);
      }
    }

    if (!list.length) {
      stats.failed++;
      if (atHome) return deny(503, 'infinitykeys_no_keys', 'No model on this computer is available in your ik:uncensored list.');
      if (freeOnly) return deny(429, 'infinitykeys_cap', 'Usage cap reached, and no model known to be free is available. Add a free model or raise the cap.');
      if (before) return deny(403, 'infinitykeys_scope', 'No key is allowed for this request (key limits or per-key usage caps).');
      if (alias === EXPLICIT_ALIAS) return deny(503, 'infinitykeys_no_keys',
        'No configured targets for ik:uncensored are available. Choose a saved key and model in Universal Key → Smart routing.');
      log({ type: 'no_candidates', route, path: subPath });
      return json(res, 503, { error: { type: 'infinitykeys_no_keys', message: route === 'gemini' && !combo && !alias
        ? 'InfinityKeys has no Google keys and no OpenAI-compatible keys in the fallback chain.'
        : route === 'anthropic'
        ? (combo ? `No key in combo ${combo.name} can take this request. Check its keys in InfinityKeys → Universal Key → Combos.` : `InfinityKeys has no ${dsh ? 'DeepSeek' : 'Anthropic'} keys and no OpenAI-compatible keys in the fallback chain.`)
        : combo ? `No key in combo ${combo.name} can take this request. Check its keys in InfinityKeys → Universal Key → Combos.` : alias ? `No keys match ${alias}. Add keys or edit the alias in InfinityKeys.` : data.chainOnly ? `The fallback chain of universal key ${data.chainOnly} is empty. Add keys to it in InfinityKeys → Universal Key.` : 'InfinityKeys fallback chain is empty. Add keys to the chain in the app.' } });
    }

    // Response cache (opt-in)
    const cacheCfg = settings.cache || {};
    const useCache = !pinnedTest && !ws && alias !== EXPLICIT_ALIAS && !contextFit && !!cacheCfg.enabled && cacheable({ method: req.method, headers: req.headers, body: gem?.stream && parsed ? { ...parsed, stream: true } : parsed });
    const ck = useCache ? cacheKey({ scope: principal.agent, route: dsh ? 'deepseek' : route, path: subPath, body: parsed }) : null;
    if (useCache) {
      const hit = cacheGet(ck, Number(cacheCfg.ttlSeconds) || 3600, now());
      const hitCand = hit && list.find(c => c.key.id === hit.meta?.keyId && c.key.provider === hit.meta?.provider
        && effModel(c) === (hit.meta?.asked ?? hit.meta?.model)) || null;
      if (hit && hitCand) {
        stats.cacheHits++; stats.served++;
        res.writeHead(hit.status, { ...(shared ? sharedHeaders(hit.headers) : hit.headers), 'x-infinitykeys-cache': 'hit' });
        res.end(hit.body);
        meter({ principal, cand: hitCand, route, subPath, status: hit.status, ok: true, usage: hit.meta?.usage, model: hit.meta?.model, cached: true, latencyMs: now() - t0, settings, cachedProvider: hit.meta?.provider });
        log({ type: 'cache_hit', route, path: subPath, key: hit.meta?.keyName, provider: hit.meta?.provider });
        return;
      }
    }

    // Budget: spend is only recorded when a request finishes, so every request is checked against an estimate first.
    //  - On its own, a request must fit what is left: its worst case when it states an output limit (max_tokens…),
    //    otherwise its input cost. Without an output limit the reply can't be bounded, so the budget is an estimate
    //    and one such request can still end a little over it.
    //  - While other requests of this key are running, a new one must fit beside their worst cases, so a request
    //    with no output limit runs on its own.
    let budgetSlot = null; let budgetAccounted = false;
    if (sk?.budgetUsd > 0 && !atHome) {
      if (res.destroyed) return;
      const open = pending.get(sk.id) || new Set();
      const slot = { cost: worstCost(list, effModel, parsed, raw?.length || 0, subPath, settings.pricingOverrides), charge: 0 };
      const used = spent({ agent: sk.id }, sk.budgetPeriod === 'total' ? 'all' : sk.budgetPeriod === 'daily' ? 'today' : 'month');
      if (!open.size) {
        const alone = Number.isFinite(slot.cost) ? slot.cost : worstCost(list, effModel, null, raw?.length || 0, '/embeddings', settings.pricingOverrides);
        slot.charge = Number.isFinite(slot.cost) ? slot.cost : Math.max(alone, sk.budgetUsd - used);
        if (used + alone > sk.budgetUsd) {
          const left = Math.max(0, sk.budgetUsd - used).toFixed(4);
          return deny(429, 'infinitykeys_budget', `This request could take unique key "${sk.label}" over its ${sk.budgetPeriod} budget ($${sk.budgetUsd}, about $${left} left). Lower max_tokens or raise the budget.`);
        }
      } else {
        slot.charge = slot.cost;
        if (!(used + [...open].reduce((n, s) => n + s.cost, 0) + slot.cost <= sk.budgetUsd)) {
          res.setHeader('Retry-After', '1');
          return deny(429, 'infinitykeys_budget_busy', `Unique key "${sk.label}" has other requests running that could use up its budget. Retry when they finish, or set max_tokens to run requests side by side.`);
        }
      }
      open.add(slot); pending.set(sk.id, open); budgetSlot = slot;
      res.once('close', () => { open.delete(slot); if (!open.size) pending.delete(sk.id); });
    }

    const slot = { cost: atHome ? 0 : mostItCosts(list, effModel, parsed, raw?.length || 0, subPath, settings.pricingOverrides), keyId: null, keyCost: 0 };
    running.add(slot);
    res.once('close', () => { running.delete(slot); for (const go of [...waiting]) go(); });

    const abort = new AbortController();
    let timing = null;   // the attempt being timed (performance.js); it only watches and never throws
    const attempts = [];
    let last = null;
    let activeCand = null; let activeModel = null; let dispatched = false; let responseStreaming = false;
    res.on('close', () => {
      if (res.writableFinished) return;
      timing?.finish(pinnedTest?.speed?.stopped || 'cancelled');
      abort.abort();
      // A non-streaming provider may already be doing the work: bill the reservation if the caller leaves first.
      if (budgetSlot && !budgetAccounted && dispatched && !wantStream && !responseStreaming && budgetSlot.charge > 0) {
        budgetAccounted = true;
        try {
          meter({ principal, cand: activeCand, route, subPath, status: 499, ok: false, usage: null, model: activeModel, asked: activeModel,
            attempts, latencyMs: now() - t0, settings, costOverride: budgetSlot.charge });
        } catch {}
      }
    });
    const timed = req.method === 'POST' && !!TEXT_PATHS[route]?.test(subPath.split('?')[0]) && (!pinnedTest || !!pinnedTest.speed);
    const keyUnchanged = ({ k, g }) => { if (pinnedTest?.speed?.discard) return false; const key = vault.read().keys.find(x => x.id === k); return !!key && keyGeneration(key) === g; };

    const path0 = subPath.split('?')[0];
    // /v1/responses (Codex CLI): OpenAI keys get it as-is; every other chain key gets it as Chat Completions, translated back.
    const viaChat = (cand) => route === 'openai' && path0 === '/responses' && !!parsed && !cand.translate && cand.key.provider !== 'openai';
    for (const cand of list) {
      const rsp = viaChat(cand);
      if (rsp && !responsesTranslatable(parsed)) {
        attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'not translatable (previous_response_id needs OpenAI\'s stored responses)' });
        continue;
      }
      if (cand.translate && route === 'gemini') {
        // generateContent and streamGenerateContent are translated; countTokens is answered here with an estimate.
        if (!parsed || req.method !== 'POST' || !gem?.translatable) {
          attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'not translatable (only POST generateContent, streamGenerateContent, countTokens)' });
          continue;
        }
        if (gem.method === 'countTokens') {
          stats.served++;
          return json(res, 200, { totalTokens: estimateGeminiTokens(parsed) }, { 'x-infinitykeys-provider': 'infinitykeys', 'x-infinitykeys-estimate': 'true' });
        }
      } else if (cand.translate || (cand.dshNative && path0 === '/v1/messages/count_tokens')) {
        // Only Messages requests are translated. count_tokens has no OpenAI equivalent, so it is answered here with an estimate.
        if (!parsed || req.method !== 'POST' || !/^\/v1\/messages(\/count_tokens)?$/.test(path0)) {
          attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'not translatable (only POST /v1/messages)' });
          continue;
        }
        if (path0 === '/v1/messages/count_tokens') {
          stats.served++;
          return json(res, 200, { input_tokens: estimateInputTokens(parsed) }, { 'x-infinitykeys-provider': 'infinitykeys', 'x-infinitykeys-estimate': 'true' });
        }
      }
      const model = effModel(cand);
      const nativePath = route === 'gemini' && gem ? geminiPathFor(gem, model) : subPath;
      const up = upstreamFor(cand.translate ? 'openai' : route, cand, cand.translate || rsp ? '/chat/completions' : nativePath, req.headers);
      if (up && (cand.translate || rsp)) up.headers['Content-Type'] = 'application/json';
      if (up && shared) up.headers['Content-Type'] = 'application/json';
      if (up && cand.key.provider === 'opencode-go') {
        up.headers['User-Agent'] = APP_AGENT;
        if (goSession) up.headers['x-opencode-session'] = goSession;
      }
      if (!up) { attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'no usable base URL (missing, or plain http to a public host)' }); continue; }
      let body = shared || rewritten ? Buffer.from(JSON.stringify(parsed)) : raw;   // re-serialised: no duplicate-key tricks past the checks
      if (parsed && route === 'openai' && (alias || combo || cand.model || !parsed.model || parsed.model === 'auto')) {
        if (model) body = Buffer.from(JSON.stringify({ ...parsed, model }));
      } else if (parsed && route === 'anthropic' && (anthropicModel || cand.nativeModel || cand.dshNative) && !cand.translate) {
        body = Buffer.from(JSON.stringify({ ...parsed, model }));
      }
      let rx = null;
      try {
        if (cand.translate) body = Buffer.from(JSON.stringify(route === 'gemini' ? geminiToOpenAIRequest(parsed, model, { stream: gemSse }) : anthropicToOpenAIRequest(parsed, model, { dsh })));
        rx = rsp ? responsesToChatRequest(parsed, model) : null;
        if (rx) body = Buffer.from(JSON.stringify(rx.body));
      } catch { return deny(400, 'infinitykeys_body', 'This request could not be read. Check the shape of its messages and tools.'); }
      const shownModel = requested || model;   // a translated reply names the model the client asked for
      // Short wait for the first byte, long wait after that (see FIRST_BYTE_MS and firstByteWaitMs).
      // A cap on this key counts its other requests too. The next key takes over; only the last one waits.
      if (settings.caps?.perKey?.[cand.key.id] && !atHome) {
        const fits = () => { const st = capStatus(settings.caps).keys[cand.key.id]; return st.state !== 'over' && !capFilledBy(st, costOf('keyCost', r => r !== slot && r.keyId === cand.key.id)); };
        let room; while (!(room = fits()) && await requestEnds(res, cand === list.at(-1) ? roomUntil : 0));
        if (res.destroyed) return;
        if (!room) {
          attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'usage cap of this key reached, or about to be by requests still running' });
          last = { status: 429, text: JSON.stringify({ error: { type: 'infinitykeys_cap_busy', message: 'The usage cap of this key is reached, or other requests could use up the rest of it.' } }), type: 'application/json', cand, idx: attempts.length - 1 };
          continue;
        }
        slot.keyId = cand.key.id; slot.keyCost = mostItCosts([cand], effModel, parsed, raw?.length || 0, subPath, settings.pricingOverrides);
      }
      const staleBeforeAttempt = revalidatePrincipal(req, principal);
      if (staleBeforeAttempt) return deny(staleBeforeAttempt.status, staleBeforeAttempt.type, staleBeforeAttempt.message);
      const firstByte = new AbortController();
      const fbWait = firstByteWaitMs({ stream: cand.translate && gem ? gemSse : wantStream, local: isLocalUpstream(up.url), gw: settings.gateway, defaults: firstByteMs });
      let fbTimer;
      const waitMore = () => { clearTimeout(fbTimer); fbTimer = setTimeout(() => firstByte.abort(new DOMException('first byte timeout', 'TimeoutError')), fbWait); fbTimer.unref?.(); };
      waitMore();
      // An answer may take as long as it needs while it keeps coming: every piece starts this wait again.
      const silence = new AbortController(); let quietTimer;
      const alive = () => { clearTimeout(quietTimer); quietTimer = setTimeout(() => silence.abort(new DOMException('the answer stopped coming', 'TimeoutError')), quietMs); quietTimer.unref?.(); };
      const tAttempt = now();
      const note = (ok) => { if (combo) comboState.record(combo, cand, ok, now() - tAttempt); };
      // Counted until this attempt is over, a whole stream included, so an idle stop never cuts a reply off.
      const release = cand.key.server ? use.begin(cand.key.id) : null;
      // The state read when the request arrived may be old by now. Counted first, then looked at again with no
      // pause between, so either a stop sees this request or this request sees the stop.
      if (cand.key.server && serverDown(vault.getKey(cand.key.id))) {
        release?.();
        attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'server stopped' });
        continue;
      }
      try {
        let tFirst = 0;
        timing = timed ? startAttempt({ key: cand.key, model, source: pinnedTest ? 'benchmark' : 'passive', clock, stillCurrent: keyUnchanged, onSample: pinnedTest?.speed?.onSample }) : null;
        const track = timing;
        alive();
        activeCand = cand; activeModel = model; dispatched = true;
        const upRes = await fetchSameOrigin(fetchImpl, up.url, { method: req.method, headers: up.headers, body: body && body.length ? body : undefined,
          signal: AbortSignal.any([abort.signal, firstByte.signal, silence.signal]) });
        alive();
        const tHead = now();   // response headers in: the first byte for answers that aren't streamed
        const isSseResp = upRes.ok && /text\/event-stream/i.test(upRes.headers.get('content-type') || '');
        // Headers arrived. Streams also wait for their first event below, and the text of an error has to arrive in time too.
        if (!upRes.ok) waitMore(); else if (!isSseResp) clearTimeout(fbTimer);
        const rl = readRateLimit(upRes.headers, now());
        if (rl) rate.set(cand.key.id, rl);
        const isSse = upRes.ok && /text\/event-stream/i.test(upRes.headers.get('content-type') || '');
        let reader = null; let first = null;
        if (isSse && upRes.body) {
          // Nothing has been sent to the client yet, so a stream that dies (or opens with an error
          // event) before its first byte can still fall over to the next key.
          responseStreaming = true;
          reader = upRes.body.getReader();
          try {
            // Signs of life are kept back: each one starts the wait again, and silence after one moves on to the next key.
            // When they go on for longer than a whole answer may take, they are passed on, so the client knows it isn't stuck.
            const held = []; let heldBytes = 0; let lastDone = false; const prelude = { kind: 0, ok: true };
            const holdMs = firstByteWaitMs({ local: isLocalUpstream(up.url), gw: settings.gateway, defaults: firstByteMs }); const t = Date.now();
            for (;;) {
              first = await reader.read(); alive(); lastDone = first.done;
              if (first.value) {
                const piece = Buffer.from(first.value);
                track?.chunk(piece); held.push(piece); heldBytes += piece.length;
                preludeOnlyCommentsStill(prelude, piece);
              }
              if (first.done || !prelude.ok || heldBytes > MAX_SSE_PRELUDE_BYTES || Date.now() - t >= holdMs) break;
              waitMore();
            }
            clearTimeout(fbTimer); tFirst = now();
            if (held.length) first = { value: held.length === 1 ? held[0] : Buffer.concat(held, heldBytes), done: lastDone };
          } catch (e) {
            clearTimeout(fbTimer);
            track?.finish(e?.name === 'TimeoutError' || firstByte.signal.aborted ? 'timeout' : 'error', { stream: true });
            if (abort.signal.aborted) return;
            if (!pinnedTest) penalize(cand, 0); note(false);
            attempts.push({ key: cand.key.name, provider: cand.key.provider, error: `stream failed before the first byte (${e.cause?.code || e.message})` });
            last = { status: 502, text: JSON.stringify({ error: { type: 'infinitykeys_stream', message: 'The provider stream failed before sending anything.' } }), type: 'application/json', cand, idx: attempts.length - 1 };
            continue;
          }
          const firstText = first.value ? Buffer.from(first.value).toString('utf8') : '';
          if (!first.done && sseStartsWithError(firstText)) {
            track?.finish('error', { status: upRes.status, stream: true });
            reader.cancel().catch(() => {});
            if (!pinnedTest) penalize(cand, 503); note(false);
            attempts.push({ key: cand.key.name, provider: cand.key.provider, error: 'stream opened with an error event' });
            last = { status: 502, text: JSON.stringify({ error: { type: 'infinitykeys_stream', message: `The provider stream opened with an error: ${firstText.slice(0, 300)}` } }), type: 'application/json', cand, idx: attempts.length - 1 };
            continue;
          }
        }
        if (upRes.ok) {
          let preBuf = null; let preUsage = null; let preTDone = 0;
          if (!reader) {
            try { preBuf = await readResponseBuffer(upRes.body, MAX_PROVIDER_RESPONSE_BYTES, () => alive()); }
            finally { clearTimeout(quietTimer); }
            preTDone = clock();
            let providerError = false;
            try {
              const j = JSON.parse(preBuf.toString('utf8'));
              preUsage = usageFromJson(j);
              const hasOutput = !!j && typeof j === 'object' && ['choices', 'data', 'content', 'candidates', 'output'].some(k => Array.isArray(j[k]) && j[k].length > 0);
              providerError = !!(j && typeof j === 'object' && j.error && !hasOutput);
            } catch {}
            if (providerError && shared) {
              const text = preBuf.subarray(0, MAX_PROVIDER_ERROR_BYTES).toString('utf8');
              track?.end({ status: upRes.status, failed: true, at: preTDone });
              if (!pinnedTest) penalize(cand, 0, upRes.headers.get('retry-after'), text, model); note(false);
              attempts.push({ key: cand.key.name, provider: cand.key.provider, status: upRes.status, error: 'provider error in successful response' });
              last = { status: 502, text, retryAfter: upRes.headers.get('retry-after'), type: upRes.headers.get('content-type') || 'application/json', cand, idx: attempts.length - 1 };
              continue;
            }
          }
          const headers = {};
          upRes.headers.forEach((v, k) => { if (!HOP_HEADERS.has(k) && (!shared || SHARED_RESPONSE_HEADERS.test(k))) headers[k] = v; });
          if (cand.translate || rx) {
            headers['content-type'] = (gem ? gemSse : parsed?.stream) ? 'text/event-stream; charset=utf-8' : 'application/json';
            headers['x-infinitykeys-translated'] = rx ? 'chat' : 'openai';
          }
          if (!shared) headers['x-infinitykeys-key'] = cand.key.name;
          headers['x-infinitykeys-provider'] = cand.key.provider;
          headers['x-infinitykeys-attempts'] = String(attempts.length + 1);
          if (useCache) headers['x-infinitykeys-cache'] = 'miss';
          stats.served++;
          if (attempts.length) stats.failovers++;
          if (ws?.onServed) { try { ws.onServed({ provider: cand.key.provider, keyName: cand.key.name, model, attempts: attempts.length + 1 }); } catch {} }
          note(true);
          cooldown.delete(cand.key.id);
          resilience.success(cand.key, model);
          if (['invalid', 'no_credits', 'error'].includes(cand.key.status?.state)) {
            vault.setStatus(cand.key.id, { state: 'valid', checkedAt: new Date().toISOString(), httpStatus: upRes.status, message: 'Worked during a gateway request' });
          }
          log({ type: pinnedTest ? 'test_prompt' : attempts.length ? 'failover_served' : 'served', route, path: subPath, key: cand.key.name, provider: cand.key.provider, attempts,
            ...(principal.scoped || principal.onCompletion ? { agent: principal.agentLabel } : {}) });
          const firstByteMs = (tFirst || tHead) - tAttempt;
          let recorded = false;
          const done = (usage, hasOutput = false, { ok = true, timed = true } = {}) => {
            if (recorded) return; recorded = true; budgetAccounted = true;
            const turn = ok && !pinnedTest && TEXT_PATHS[route]?.test(path0) ? switchOf({ agent: principal.agent, session: conversation, body: parsed, usage,
              target: { keyId: cand.key.id, keyName: cand.key.name, provider: cand.key.provider, model }, failover: attempts.length > 0 }) : null;
            meter({ principal, cand, route, subPath, status: upRes.status, ok, usage, timing: timed ? { firstByteMs, totalMs: now() - tAttempt } : null,
              model: usage?.model || model, asked: model, attempts, latencyMs: now() - t0, settings, turn });
            if (hasOutput) principal.onCompletion?.();
          };
          if (reader) {
            const sse = new SseUsage();
            const pc = promptChars(parsed); let broke = false;
            const tr = cand.translate ? (route === 'gemini' ? new OpenAIToGeminiStream(shownModel) : new OpenAIToAnthropicStream(shownModel)) : rx ? new ChatToResponsesStream(shownModel, rx.custom) : null;
            const sharedSse = shared ? createSharedSseSanitizer() : null;
            const tap = new Transform({
              transform(chunk, _enc, cb) {
                try { sse.feed(chunk); if (!res.destroyed && (sse.chars > 0 || sse.tokensOut > 0)) principal.onCompletion?.(); } catch {}
                let o;
                try { o = tr ? tr.feed(chunk) : chunk; } catch (e) { broke = true; return cb(e); }
                if (o && sharedSse) o = sharedSse.push(o);
                if (o && ws?.onChunk) { try { ws.onChunk(o); } catch {} }
                cb(null, o ? Buffer.from(o) : undefined);
              },
              flush(cb) {
                try { done(sse.result(pc), sse.chars > 0 || sse.tokensOut > 0); } catch {}
                try {
                  let o = tr?.end() || '';
                  if (sharedSse) o = (o ? sharedSse.push(o) : '') + sharedSse.end();
                  if (o) this.push(Buffer.from(o));
                } catch (e) { return cb(e); }
                cb();
              }
            });
            tap.on('error', () => res.destroy());   // a reply that can't be translated ends here, not the whole app
            res.writeHead(upRes.status, headers);
            async function* rest() {
              if (first.value) yield Buffer.from(first.value);
              if (first.done) { track?.end({ status: upRes.status, stream: true }); return; }
              for (;;) {
                let r;
                try { r = await reader.read(); } catch (e) { broke = !abort.signal.aborted; track?.finish(e?.name === 'TimeoutError' ? 'timeout' : 'error', { stream: true }); throw e; }
                if (r.done) { clearTimeout(quietTimer); track?.end({ status: upRes.status, stream: true }); return; }
                alive();
                track?.chunk(r.value);
                yield Buffer.from(r.value);
              }
            }
            res.on('close', () => {
              clearTimeout(quietTimer);
              if (res.writableFinished) return;
              reader.cancel().catch(() => {});
              // The client left first (Codex and Hermes do, right after the last event) or the provider died. It still used
              // the key, so it counts. Only a reply whose final usage arrived is complete enough to be a response time.
              try { done(sse.result(pc), false, { ok: !broke, timed: !broke && sse.real }); } catch {}
            });
            Readable.from(rest()).on('error', () => res.destroy()).pipe(tap).pipe(res);
          } else {
            let buf = preBuf;
            let usage = preUsage; let refused = false;
            const tDone = preTDone;
            try { const j = JSON.parse(buf.toString('utf8')); usage = usageFromJson(j); refused = !!j?.error && !j.choices; } catch {}
            track?.end({ status: upRes.status, tokens: usage?.tokensOut || null, failed: refused, at: tDone });
            if (cand.translate && route === 'gemini') {
              // A Gemini stream asked for with alt=sse gets events; without it, Google answers with a JSON array.
              try {
                const g = openAIToGeminiResponse(JSON.parse(buf.toString('utf8')), shownModel);
                buf = Buffer.from(gemSse ? geminiToSse(g) : gem?.stream ? JSON.stringify([g]) : JSON.stringify(g));
              } catch {}
            } else if (cand.translate) {
              // A stream was asked for but the provider answered in one piece: sent as Anthropic stream events anyway.
              try {
                const msg = openAIToAnthropicResponse(JSON.parse(buf.toString('utf8')), shownModel);
                buf = Buffer.from(parsed?.stream ? anthropicMessageToSse(msg) : JSON.stringify(msg));
              } catch {}
            } else if (rx) {
              try {
                const resp = chatToResponsesResponse(JSON.parse(buf.toString('utf8')), shownModel, rx.custom);
                buf = Buffer.from(parsed?.stream ? responsesToSse(resp) : JSON.stringify(resp));
              } catch {}
            }
            if (!usage && parsed) usage = { tokensIn: estimateTokens(promptChars(parsed)), tokensOut: estimateTokens(buf.length), model, estimated: true };
            let hasReply = false;
            try {
              const answer = JSON.parse(buf.toString('utf8'));
              const text = content => typeof content === 'string' ? content.length > 0 : Array.isArray(content) && content.some(part => typeof part?.text === 'string' && part.text.length > 0);
              hasReply = (answer.choices || []).some(c => text(c.message?.content) || text(c.text) || c.message?.tool_calls?.length > 0)
                || text(answer.content) || (answer.output || []).some(item => text(item.content));
            } catch { /* Only recognizable successful completion output confirms a connection. */ }
            res.writeHead(upRes.status, headers);
            res.end(buf);
            if (useCache && upRes.status === 200) {
              try { cachePut(ck, { status: upRes.status, headers: { ...headers, 'x-infinitykeys-cache': undefined }, body: buf,
                meta: { keyId: cand.key.id, keyName: cand.key.name, provider: cand.key.provider, model: usage?.model || model, asked: model, usage } }, cacheCfg.maxMb, now()); } catch {}
            }
            done(usage, hasReply);
          }
          return;
        }
        track?.finish(outcomeFor(upRes.status), { status: upRes.status });
        const text = (await readResponseText(upRes.body, MAX_PROVIDER_ERROR_BYTES).catch(() => ({ text: '' }))).text;
        clearTimeout(fbTimer); clearTimeout(quietTimer);
        if (!pinnedTest) penalize(cand, upRes.status, upRes.headers.get('retry-after'), text, model); note(false);
        attempts.push({ key: cand.key.name, provider: cand.key.provider, status: upRes.status, ...(classifyFailure(upRes.status, text) === 'no_credits' ? { reason: 'out_of_credits' } : modelUnavailable(upRes.status, text) ? { reason: 'model_unavailable' } : {}) });
        last = { status: upRes.status, text, retryAfter: upRes.headers.get('retry-after'), type: upRes.headers.get('content-type') || 'application/json', cand, idx: attempts.length - 1 };
      } catch (e) {
        clearTimeout(fbTimer); clearTimeout(quietTimer);
        if (abort.signal.aborted) return;   // client went away
        if (!pinnedTest) penalize(cand, 0); note(false);
        const timedOut = e.name === 'TimeoutError' || firstByte.signal.aborted;
        timing?.finish(timedOut ? 'timeout' : 'error');
        attempts.push({ key: cand.key.name, provider: cand.key.provider, error: timedOut ? 'timeout' : /redirect/i.test(String(e.cause?.message || e.message)) ? 'redirect refused' : (e.cause?.code || e.message) });
      } finally {
        // A stream is still being piped when this block ends: count it until the response closes.
        if (release) { if (res.headersSent && !res.writableEnded && !res.destroyed) res.once('close', release); else release(); }
      }
    }
    stats.failed++;
    // Relay a provider's own error only when it came from the final attempt. When a later key failed without an
    // HTTP answer (timeout, refused connection), that earlier error is stale and misleading: a dead cloud key's
    // 401 would read as "bad API key" when the real problem is the local model behind it timing out.
    if (last && last.idx !== attempts.length - 1) last = null;
    const finalTimedOut = attempts.at(-1)?.error === 'timeout';
    const failStatus = last?.status || (finalTimedOut ? 504 : 502);
    // A probe of an endpoint the providers don't serve (Hermes asks for GET /v1/props, a llama.cpp endpoint, at
    // start) fails on every key without anything being wrong with the chain: logged, but marked so no alert fires.
    const probe = !isModelRequest(route, req.method, subPath);
    log({ type: pinnedTest ? 'test_prompt_failed' : 'all_failed', route, path: subPath, attempts, ...(probe ? { probe: true } : {}) });
    meter({ principal, cand: last?.cand || null, route, subPath, status: failStatus, ok: false, usage: null, model: null, attempts, latencyMs: now() - t0, settings });
    budgetAccounted = true;
    const hdr = { 'x-infinitykeys-attempts': String(attempts.length) };
    if (pinnedTest) {
      if (last?.retryAfter && (/^\d{1,5}$/.test(last.retryAfter) || Number.isFinite(Date.parse(last.retryAfter)))) hdr['retry-after'] = last.retryAfter;
      const reason = attempts.at(-1)?.reason || '';
      return json(res, failStatus, { error: { type: 'infinitykeys_test', reason } }, hdr);
    }
    // A shared key never sees the provider's words or the owner's key names: errors can echo key fragments, account ids or headers.
    if (shared) {
      const status = failStatus;
      return json(res, status, { error: { type: 'infinitykeys_upstream', code: safeErrorCode(last?.text, list.map(c => c.key.secret)), message: `The provider could not complete the request (HTTP ${status}).` } }, hdr);
    }
    if (route === 'openai' && /^\/responses(\/|\?|$)/.test(subPath) && last && [404, 405, 501].includes(last.status) && !viaChat(last.cand)) {
      return json(res, last.status, { error: { type: 'infinitykeys_unsupported', message: 'This Responses API request (/v1/responses) could only go to OpenAI keys, and none of them could serve it. Requests that continue a stored response (previous_response_id) need OpenAI; others are translated for every key in the fallback chain.', attempts } }, hdr);
    }
    if (last) {
      // The owner sees the provider's words, but never a stored key echoed back in them.
      let text = list.reduce((t, c) => (c.key.secret ? t.split(c.key.secret).join('[redacted]') : t), String(last.text));
      if (last.cand?.translate) { text = JSON.stringify(route === 'gemini' ? openAIErrorToGemini(text, last.status) : openAIErrorToAnthropic(text, last.status)); last.type = 'application/json'; }
      res.writeHead(last.status, { 'Content-Type': last.type, ...hdr }); return res.end(text);
    }
    const summary = attempts.map(a => `${a.key}: ${a.status ? `HTTP ${a.status}` : a.error === 'timeout' ? 'no reply in time' : a.error}`).join('; ');
    json(res, failStatus, { error: { type: 'infinitykeys_all_failed', message: `Every key in the fallback chain failed${summary ? ` (${summary})` : ''}.`, attempts } }, hdr);
  }

  const usedNonces = new Map();             // nonce -> when it can be forgotten
  async function approval(req, res, src = 'unknown', rawText = null) {
    let body = {};
    try { body = JSON.parse((rawText ?? (await readBody(req, 64 * 1024)).toString('utf8')) || '{}'); } catch {}
    if (Array.isArray(body.lines) && body.lines.length > 150) {
      return json(res, 400, { approved: false, reason: 'Too many approval lines to display without truncation.' });
    }
    const lines = Array.isArray(body.lines) ? body.lines.map(l => String(l ?? '').slice(0, 320)).filter(Boolean) : undefined;
    const info = { action: APPROVAL_ACTIONS.includes(body.action) ? body.action : 'read_secret',
      keyId: String(body.keyId || ''), keyName: String(body.keyName || '').slice(0, 100), provider: String(body.provider || '').slice(0, 60),
      requester: String(body.requester || 'an MCP agent').slice(0, 100), summary: String(body.summary || '').slice(0, 300),
      ...(lines?.length ? { lines } : {}) };
    const rec = (ok, reason) => appendAudit({ event: 'approval', agentLabel: String(info.requester).slice(0, 60), ok, action: info.action, reason, keyId: info.keyId || undefined, source: src });
    if (!approver) { rec(false, 'no approver running'); return json(res, 503, { approved: false, reason: 'No approver is running. Open the InfinityKeys app to approve secret requests.' }); }
    const refused = limiter.check(info);
    if (refused) { rec(false, refused); return json(res, 429, { approved: false, reason: refused }); }
    limiter.start();
    let timer;
    const timeout = new Promise(r => { timer = setTimeout(() => r({ approved: false, reason: 'timed out' }), approvalTimeoutMs); });
    const decision = await Promise.race([Promise.resolve(approver(info)).then(v => (typeof v === 'object' ? v : { approved: !!v })).catch(() => ({ approved: false, reason: 'error' })), timeout]);
    clearTimeout(timer);
    limiter.finish(info, !!decision.approved);
    rec(!!decision.approved, decision.reason || (decision.approved ? 'approved' : 'denied'));
    const nonce = typeof body.nonce === 'string' ? body.nonce : '';
    json(res, 200, { approved: !!decision.approved, reason: decision.reason || (decision.approved ? 'approved' : 'denied'),
      ...(nonce ? { mac: approvalMac('answer', nonce, !!decision.approved, info.action, info.keyId) } : {}) });
  }

  /** The MCP server's approval request, proven with a MAC instead of the universal key. */
  async function signedApproval(req, res, src) {
    const text = (await readBody(req, 64 * 1024)).toString('utf8');
    let body = null; try { body = JSON.parse(text); } catch {}
    const t = now();
    for (const [n, until] of usedNonces) if (until <= t) usedNonces.delete(n);
    const fresh = body && typeof body.nonce === 'string' && body.nonce.length >= 16 && Math.abs(t - Number(body.at)) < APPROVAL_MAX_AGE_MS && !usedNonces.has(body.nonce);
    if (!fresh || !macMatches(req.headers[APPROVAL_HEADER], 'request', text)) {
      return rejectEarly(req, res, '/infinitykeys/approval', 401, 'infinitykeys_auth', 'This approval request could not be verified.');
    }
    usedNonces.set(body.nonce, t + 2 * APPROVAL_MAX_AGE_MS);
    return approval(req, res, src, text);
  }

  const networkHosts = () => servers.filter(s => s.host !== '127.0.0.1').map(s => s.host);

  // Pre-auth refusals (wrong Host header, browser Origin) count as blocked and are audited, throttled to one
  // audit line per source and reason every 10 s so a flood can't push real history out of the audit file.
  const earlyAuditAt = new Map();
  function rejectEarly(req, res, p, status, type, message) {
    stats.blocked++;
    const src = req.socket?.remoteAddress || 'unknown', k = `${src}|${type}`, t = now();
    if (t - (earlyAuditAt.get(k) || 0) > 10_000) {
      if (earlyAuditAt.size > 500) earlyAuditAt.clear();
      earlyAuditAt.set(k, t);
      appendAudit({ event: 'blocked', agentLabel: 'unauthenticated', ok: false, status, reason: type.replace(/^infinitykeys_/, ''), path: p, source: src });
    }
    return json(res, status, { error: { type, message } });
  }

  let localDshBusy = false;
  async function handleLocalDsh(req, res, p, data, master, remote) {
    const fail = (status, type, message, headers) => json(res, status, { type: 'error', error: { type, message } }, headers);
    if (!master || remote || req.headers.origin) return fail(403, 'permission_error', 'Local DSH requires the universal key on this computer, outside a browser.');
    const route = parseLocalDshPath(p);
    if (!route || req.method !== 'POST') return fail(404, 'not_found_error', 'Local DSH supports POST /v1/messages and /v1/messages/count_tokens.');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return fail(415, 'invalid_request_error', 'Send a JSON Messages request.');
    if (localDshBusy) return fail(429, 'rate_limit_error', 'Another local DSH request is running.');
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'rate_limit_error', 'The global cap is set to block requests.');
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    localDshBusy = true;
    try {
      let body, plan;
      const uploadTimeout = AbortSignal.timeout(8000);
      let raw;
      try { raw = await readBody(req, LOCAL_DSH_BODY_LIMIT, AbortSignal.any([controller.signal, uploadTimeout])); }
      catch (e) {
        if (uploadTimeout.aborted && !res.destroyed) return fail(408, 'invalid_request_error', 'The local DSH request timed out during upload.', { Connection: 'close' });
        throw e;
      }
      try {
        body = JSON.parse(raw.toString('utf8'));
        plan = planLocalDsh(body, route.model);
      } catch { return fail(400, 'invalid_request_error', 'Local DSH accepts a bounded text conversation and function tools, not files or images.'); }
      if (route.countTokens) return json(res, 200, { input_tokens: estimateInputTokens(body) }, { 'x-infinitykeys-estimate': 'true' });
      const secrets = vaultSecrets(data);
      // Keep real vault credentials out of the local daemon, but respect the user's pattern-scanning mode.
      // Treating every key-like pattern as an exact secret breaks DSH on ordinary temp filenames or tool IDs.
      const known = secrets.map(s => s.value).filter(v => typeof v === 'string' && v.length >= 1);
      const queue = [plan];
      while (queue.length) {
        const value = queue.pop();
        if (typeof value === 'string' && known.some(key => value.includes(key)))
          return fail(400, 'invalid_request_error', 'A local DSH guardrail blocked a saved credential.');
        if (value && typeof value === 'object') for (const item of Object.values(value)) queue.push(item);
      }
      const guarded = applyGuardrails(plan, data.settings.guardrails, { secrets });
      if (guarded.blocked) return fail(400, 'invalid_request_error', 'A local DSH guardrail blocked the request.');
      const result = await runLocalDsh(guarded.body, { signal: controller.signal, fetchImpl: localFetchImpl });
      if (res.destroyed) return;
      if (body.stream === true) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(anthropicMessageToSse(result));
      }
      return json(res, 200, result);
    } catch (e) {
      if (res.destroyed) return;
      if (e.status === 413) return fail(413, 'invalid_request_error', 'The local DSH request exceeds 256 KiB.', { Connection: 'close' });
      return fail(503, 'overloaded_error', 'The pinned local Ollama model could not complete the request. No cloud fallback was attempted.');
    } finally {
      localDshBusy = false;
      res.removeListener('close', disconnect);
    }
  }

  let visualTextBusy = false;
  async function handleLocalImageText(req, res, data, master, remote) {
    const fail = (status, type, message, headers) => json(res, status, { error: { type: 'infinitykeys_image_' + type, message } }, headers);
    if (!master || remote || req.headers.origin) return fail(403, 'access', 'Image text recognition requires the universal key on this computer, outside a browser.');
    if (req.method !== 'POST') return fail(405, 'method', 'Use POST for image text recognition.');
    if (!recognizeImage) return fail(501, 'platform', 'Offline image text recognition requires macOS.');
    const format = imageTextFormat(req.headers['content-type']);
    if (!format) return fail(415, 'input', 'Send raw PNG or JPEG bytes with their matching Content-Type.');
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'cap', 'The global cap is set to block requests.');
    if (visualTextBusy) return fail(429, 'busy', 'Image or video text recognition is already running.');
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    visualTextBusy = true;
    try {
      let raw;
      const uploadTimeout = AbortSignal.timeout(10000);
      try { raw = await readBody(req, IMAGE_MAX_BYTES, AbortSignal.any([controller.signal, uploadTimeout])); }
      catch (e) {
        if (uploadTimeout.aborted && !res.destroyed) return fail(408, 'timeout', 'The image upload timed out.', { Connection: 'close' });
        throw e;
      }
      if (!validateImageTextInput(raw, format)) throw new InvalidOcrImage();
      const result = await recognizeImage(raw, { format, signal: controller.signal });
      if (res.destroyed) return;
      if (!validImageTextResult(result)) throw new Error('Invalid OCR result.');
      const secrets = vaultSecrets(data);
      const g = applyGuardrails({ messages: [{ role: 'user', content: result.text }] }, { ...data.settings.guardrails, secrets: 'block' }, { secrets });
      if (g.blocked) return fail(400, 'guardrail', 'A guardrail blocked the recognized text. Matched text is not shown.');
      return json(res, 200, { text: g.body.messages[0].content, width: result.width, height: result.height, provider: 'apple-vision-local' }, { 'Cache-Control': 'no-store' });
    } catch (e) {
      if (res.destroyed) return;
      if (e.status === 413) return fail(413, 'input', 'The image exceeds 8 MiB.', { Connection: 'close' });
      if (e instanceof InvalidOcrImage) return fail(400, 'input', 'Use a complete, still PNG or JPEG, at most 4096 pixels per side and 12 megapixels.');
      if (e instanceof ImageTextUnavailable) return fail(503, 'engine', e.message);
      return fail(502, 'backend', 'The offline engine could not recognize the image.');
    } finally {
      visualTextBusy = false;
      res.removeListener('close', disconnect);
    }
  }

  async function handleLocalImageLabels(req, res, data, master, remote) {
    const fail = (status, type, message, headers) => json(res, status, { error: { type: 'infinitykeys_image_labels_' + type, message } }, headers);
    if (!master || remote || req.headers.origin) return fail(403, 'access', 'Image labeling requires the universal key on this computer, outside a browser.');
    if (req.method !== 'POST') return fail(405, 'method', 'Use POST for image labeling.');
    if (!labelImage) return fail(501, 'platform', 'Offline image labeling requires macOS.');
    const format = imageLabelsFormat(req.headers['content-type']);
    if (!format) return fail(415, 'input', 'Send raw PNG or JPEG bytes with their matching Content-Type.');
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'cap', 'The global cap is set to block requests.');
    if (visualTextBusy) return fail(429, 'busy', 'Image or video analysis is already running.');
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    visualTextBusy = true;
    try {
      let raw;
      const uploadTimeout = AbortSignal.timeout(10000);
      try { raw = await readBody(req, IMAGE_LABELS_MAX_BYTES, AbortSignal.any([controller.signal, uploadTimeout])); }
      catch (e) {
        if (uploadTimeout.aborted && !res.destroyed) return fail(408, 'timeout', 'The image upload timed out.', { Connection: 'close' });
        throw e;
      }
      if (!validateImageLabelsInput(raw, format)) throw new InvalidLabelImage();
      const result = await labelImage(raw, { format, signal: controller.signal });
      if (res.destroyed) return;
      if (!validImageLabelsResult(result)) throw new Error('Invalid image label result.');
      const secrets = vaultSecrets(data);
      const g = applyGuardrails({ messages: result.labels.map(l => ({ role: 'user', content: l.label })) },
        { ...data.settings.guardrails, secrets: 'block' }, { secrets });
      if (g.blocked) return fail(400, 'guardrail', 'A guardrail blocked an image label. Matched text is not shown.');
      const labels = result.labels.map(({ score }, index) => ({ label: g.body.messages[index].content, score }));
      return json(res, 200, { width: result.width, height: result.height, labels, provider: 'apple-vision-local' });
    } catch (e) {
      if (res.destroyed) return;
      if (e.status === 413) return fail(413, 'input', 'The image exceeds 8 MiB.', { Connection: 'close' });
      if (e instanceof InvalidLabelImage) return fail(400, 'input', 'Use a complete, still PNG or JPEG, at most 4096 pixels per side and 12 megapixels.');
      if (e instanceof ImageLabelsUnavailable) return fail(503, 'engine', 'The local image-labeling helper is unavailable.');
      return fail(502, 'backend', 'The offline engine could not label the image.');
    } finally {
      visualTextBusy = false;
      res.removeListener('close', disconnect);
    }
  }

  async function handleLocalVideoText(req, res, data, master, remote) {
    const fail = (status, type, message, headers) => json(res, status, { error: { type: 'infinitykeys_video_' + type, message } }, headers);
    if (!master || remote || req.headers.origin) return fail(403, 'access', 'Video text recognition requires the universal key on this computer, outside a browser.');
    if (req.method !== 'POST') return fail(405, 'method', 'Use POST for video text recognition.');
    if (!recognizeVideo) return fail(501, 'platform', 'Offline video text recognition requires macOS.');
    if (!localVideoTextFormat(req.headers['content-type'])) return fail(415, 'input', 'Send a video-only MJPEG AVI as raw bytes with Content-Type video/x-msvideo.');
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'cap', 'The global cap is set to block requests.');
    if (visualTextBusy) return fail(429, 'busy', 'Image or video text recognition is already running.');
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    res.once('close', disconnect);
    visualTextBusy = true;
    try {
      let raw;
      const uploadTimeout = AbortSignal.timeout(12000);
      try { raw = await readBody(req, LOCAL_VIDEO_TEXT_MAX_BODY, AbortSignal.any([controller.signal, uploadTimeout])); }
      catch (e) {
        if (uploadTimeout.aborted && !res.destroyed) return fail(408, 'timeout', 'The video upload timed out.', { Connection: 'close' });
        throw e;
      }
      const video = validateLocalVideo(raw);
      const result = await recognizeVideo(video, { signal: controller.signal });
      if (res.destroyed) return;
      if (!validVideoTextResult(result)) throw new Error('Invalid video OCR result.');
      const secrets = vaultSecrets(data);
      const g = applyGuardrails({ messages: result.frames.map(f => ({ role: 'user', content: f.text })) },
        { ...data.settings.guardrails, secrets: 'block' }, { secrets });
      if (g.blocked) return fail(400, 'guardrail', 'A guardrail blocked text in the video. Matched text is not shown.');
      const frames = result.frames.map((f, index) => ({ timestampMs: f.timestampMs, text: g.body.messages[index].content }));
      return json(res, 200, { width: result.width, height: result.height, durationMs: result.durationMs, frames, provider: 'apple-vision-local' });
    } catch (e) {
      if (res.destroyed) return;
      if (e.status === 413) return fail(413, 'input', 'The video exceeds 16 MiB.', { Connection: 'close' });
      if (e instanceof InvalidOcrVideo) return fail(400, 'input', e.message);
      if (e instanceof InvalidOcrImage) return fail(400, 'input', 'A sampled video frame could not be decoded.');
      if (e instanceof VideoTextUnavailable) return fail(503, 'engine', e.message);
      return fail(502, 'backend', 'The offline engine could not recognize the video.');
    } finally {
      visualTextBusy = false;
      res.removeListener('close', disconnect);
    }
  }

  let transcriptionBusy = false;
  async function handleLocalTranscription(req, res, data, master, remote) {
    const fail = (status, type, message) => json(res, status, { error: { type, message } });
    if (!master || remote || req.headers.origin) return fail(403, 'infinitykeys_transcribe_access', 'Local transcription requires the universal key on this computer. Browser and scoped keys cannot use it.');
    if (req.method !== 'POST') return fail(405, 'infinitykeys_transcribe_method', 'Use POST for local transcription.');
    if (!transcribe) return fail(501, 'infinitykeys_transcribe_platform', 'Local transcription is available only on macOS.');
    const format = localTranscriptionFormat(req.headers['content-type']);
    if (!format) return fail(415, 'infinitykeys_transcribe_input', 'Upload WAV, MP3, or AIFF with its audio Content-Type.');
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'infinitykeys_transcribe_cap', 'The global cap is set to block requests.');
    if (transcriptionBusy) return fail(429, 'infinitykeys_transcribe_busy', 'A transcription is already running.');
    const controller = new AbortController();
    const disconnected = () => controller.abort();
    res.once('close', disconnected);
    transcriptionBusy = true;
    try {
      const raw = await readBody(req, LOCAL_TRANSCRIBE_MAX_BODY);
      let wav;
      try { wav = await normalizeTranscriptionAudio(raw, { format, signal: controller.signal }); }
      catch (e) {
        if (e instanceof TranscriptionUnavailable || controller.signal.aborted) throw e;
        return fail(400, 'infinitykeys_transcribe_input', e.message);
      }
      const transcript = await transcribe(wav, { signal: controller.signal });
      if (res.destroyed) return;
      if (typeof transcript !== 'string' || Buffer.byteLength(transcript, 'utf8') > 256 * 1024) throw new Error('Invalid backend response.');
      const secrets = vaultSecrets(data);
      const g = applyGuardrails({ messages: [{ role: 'user', content: transcript }] }, { ...data.settings.guardrails, secrets: 'block' }, { secrets });
      if (g.blocked) {
        log({ type: 'transcription_blocked', reason: g.blocked });
        return fail(400, 'infinitykeys_transcribe_guardrail', 'A guardrail blocked this transcript. Matched text is not shown.');
      }
      log({ type: 'transcription_finished' });
      return json(res, 200, { text: g.body.messages[0].content, language: 'en', provider: 'whisper-local' });
    } catch (e) {
      if (res.destroyed) return;
      if (e.status === 413) return json(res, 413, { error: { type: 'infinitykeys_transcribe_input', message: 'The audio file exceeds 16 MiB.' } }, { Connection: 'close' });
      if (e instanceof TranscriptionUnavailable) return fail(503, 'infinitykeys_transcribe_engine', e.message);
      return fail(502, 'infinitykeys_transcribe_backend', 'The offline engine could not transcribe the clip.');
    } finally {
      transcriptionBusy = false;
      res.removeListener('close', disconnected);
    }
  }

  let speechBusy = false;
  async function handleLocalSpeech(req, res, data, master, remote) {
    const fail = (status, type, message) => json(res, status, { error: { type, message } });
    if (!master || remote || req.headers.origin) return fail(403, 'infinitykeys_speech_access', 'Local speech requires the universal key on this computer. Browser sessions and scoped keys cannot use it.');
    if (req.method !== 'POST') return fail(405, 'infinitykeys_speech_method', 'Use POST for local speech.');
    if (!renderSpeech) return fail(501, 'infinitykeys_speech_platform', 'Local speech is available only on macOS.');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return fail(415, 'infinitykeys_speech_input', 'Send a JSON request.');
    const raw = await readBody(req, LOCAL_SPEECH_MAX_BODY);
    let input;
    try { input = speechText(JSON.parse(raw.toString('utf8'))); }
    catch { return fail(400, 'infinitykeys_speech_input', 'Send JSON with only an input field: plain text up to 1600 UTF-8 bytes, without speech markup.'); }
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'infinitykeys_speech_cap', 'The global cap is set to block requests.');

    const secrets = vaultSecrets(data);
    const guarded = applyGuardrails({ messages: [{ role: 'user', content: input }] }, { ...data.settings.guardrails, secrets: 'block' }, { secrets });
    if (guarded.blocked) {
      log({ type: 'speech_blocked', reason: guarded.blocked });
      return fail(400, 'infinitykeys_speech_guardrail', 'A guardrail blocked this speech request. Matched text is not shown.');
    }
    if (speechBusy) return fail(429, 'infinitykeys_speech_busy', 'Speech is already rendering. Try again in a moment.');
    const controller = new AbortController();
    const disconnected = () => controller.abort();
    res.once('close', disconnected);
    speechBusy = true;
    try {
      const wav = await renderSpeech(guarded.body.messages[0].content, { signal: controller.signal });
      if (!isWav(wav)) throw new Error('Unexpected speech engine output');
      if (!res.destroyed) {
        log({ type: 'speech_rendered' });
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        res.end(wav);
      }
    } catch {
      if (!res.destroyed) return fail(502, 'infinitykeys_speech_backend', 'The local speech engine could not generate audio. Check that the Samantha system voice is installed.');
    } finally {
      speechBusy = false;
      res.removeListener('close', disconnected);
    }
  }

  let pipelineBusy = false;
  async function handleLocalPipeline(req, res, p, data, principal, remote) {
    const fail = (status, type, message, stage) => json(res, status, { error: { type, message, ...(stage ? { stage } : {}) } });
    const master = !!principal.master;
    const scoped = principal.scoped;
    const allows = (key, model) => key?.allowLocalWorkflows === true && key.kind === 'agent' &&
      key.providers?.length === 1 && key.providers.includes('ollama') && (model == null || key.models?.includes(model));
    if (remote || req.headers.origin || (!master && !allows(scoped))) return fail(403, 'infinitykeys_pipeline_access',
      'Local workflows require the universal key or an explicitly enabled Ollama agent key on this computer.');
    if (req.method !== 'POST') return fail(405, 'infinitykeys_pipeline_method', 'Use POST for local pipelines.');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) return fail(415, 'infinitykeys_pipeline_input', 'Send a JSON request.');
    const body = await readBody(req, LOCAL_PIPELINE_BODY_MAX);
    let value;
    try { value = JSON.parse(body.toString('utf8')); }
    catch { return fail(400, 'infinitykeys_pipeline_input', 'Send a JSON object.'); }
    const preview = p.endsWith('/preview');
    const kind = p.startsWith('/infinitykeys/fusion/') ? 'fusion' : 'pipeline';
    let plan;
    try { plan = planLocalPipeline(value, { preview, kind }); }
    catch (e) {
      if (e instanceof PipelineError) return fail(e.status, e.code, e.message, e.stage);
      throw e;
    }
    if (!master && plan.stages.some(stage => !allows(scoped, stage.model))) {
      return fail(403, 'infinitykeys_pipeline_scope', 'A requested model is not included in this key’s local workflow scope.');
    }
    if (preview) return json(res, 200, summarizeLocalPipeline(plan));
    const cap = capStatus(data.settings.caps);
    if (cap.global.state === 'over' && cap.action === 'block') return fail(429, 'infinitykeys_pipeline_cap', 'The global spending cap is set to block requests.');
    if (pipelineBusy) return fail(429, 'infinitykeys_pipeline_busy', 'A local pipeline is already running. Try again when it finishes.');
    pipelineBusy = true;
    const controller = new AbortController();
    const disconnected = () => controller.abort();
    res.once('close', disconnected);
    try {
      const secrets = vaultSecrets(data);
      const authorizeStage = (stage, n) => {
        if (master) return;
        const fresh = vault.matchScopedToken(presentedToken(req));
        if (!allows(fresh, stage.model) || fresh.revokedAt || (fresh.expiresAt && Date.parse(fresh.expiresAt) <= now())) {
          throw new PipelineError(403, 'infinitykeys_pipeline_scope', 'The local workflow key is no longer authorized.', n);
        }
        if (fresh.budgetUsd > 0 && spent({ agent: fresh.id }, fresh.budgetPeriod === 'total' ? 'all' : fresh.budgetPeriod === 'daily' ? 'today' : 'month') >= fresh.budgetUsd) {
          throw new PipelineError(429, 'infinitykeys_pipeline_cap', 'The local workflow key has hit its spending cap.', n);
        }
      };
      if (!master) authorizeStage(plan.stages[0], 1);
      const result = await runLocalPipeline(plan, { fetchImpl, signal: controller.signal, guardrails: data.settings.guardrails, secrets, authorizeStage });
      log({ type: 'pipeline_finished', workflow: kind, stages: result.stagesCompleted });
      if (!res.destroyed) return json(res, 200, result);
    } catch (e) {
      if (!(e instanceof PipelineError)) throw e;
      log({ type: 'pipeline_stopped', workflow: kind, reason: e.code, stage: e.stage });
      if (!res.destroyed) return fail(e.status, e.code, e.message, e.stage);
    } finally {
      pipelineBusy = false;
      res.removeListener('close', disconnected);
    }
  }

  async function handle(req, res) {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return rejectEarly(req, res, '/', 400, 'infinitykeys_path', 'That path is not allowed.'); }
    const p = url.pathname;
    // Only answer to loopback host names, and never to web pages: a browser tab
    // (or a DNS-rebinding site) must not be able to drive the local gateway.
    // Network mode: callers on another machine must use an exact bound interface address as Host,
    // may never be a browser page, and must present the network access key or a scoped key.
    const remote = !isLoopbackAddress(req.socket.remoteAddress);
    let snapshot;
    const readVault = () => snapshot ??= vault.read();
    const usesDashboard = ui && (p === '/ui' || p.startsWith('/ui/'));
    const storedDns = remote || usesDashboard ? String(readVault().settings.network?.magicDns || '').toLowerCase().replace(/\.$/, '') : '';
    const magicDns = storedDns && isVerifiedSelfTailscaleHost(storedDns, { maxAgeMs: 5000 }) ? storedDns : '';
    if (usesDashboard) {
      if (await ui.handle(req, res, { remote, hosts: networkHosts(), magicDns })) return;
      snapshot = undefined; // Do not keep a pre-await authorization snapshot.
    }
    if (remote) {
      if (!allowedHostFor(req.headers.host, [...networkHosts(), ...(magicDns ? [magicDns] : [])])) return rejectEarly(req, res, p, 421, 'infinitykeys_host', 'Use the gateway\'s Tailscale IP address or verified MagicDNS name shown in InfinityKeys.');
      const remoteHost = hostFromHeader(req.headers.host);
      if (isTailscaleIp(remoteHost) && !isVerifiedSelfTailscaleHost(remoteHost, { maxAgeMs: 5000 })) return rejectEarly(req, res, p, 421, 'infinitykeys_host', 'Use the gateway\'s Tailscale IP address or verified MagicDNS name shown in InfinityKeys.');
      if (req.headers.origin) return rejectEarly(req, res, p, 403, 'infinitykeys_origin', 'Browser requests are not allowed over the network.');
    } else {
      if (!allowedGatewayHost(req.headers.host)) return rejectEarly(req, res, p, 421, 'infinitykeys_host', 'Use http://127.0.0.1 to reach the InfinityKeys gateway.');
      // The only web page allowed is one served by this gateway itself, not any other site or app on this Mac.
      const origin = String(req.headers.origin || '').toLowerCase();
      const ownPort = server?.address()?.port;
      if (origin && !['127.0.0.1', 'localhost', '[::1]'].some(h => origin === `http://${h}:${ownPort}`)) {
        return rejectEarly(req, res, p, 403, 'infinitykeys_origin', 'Browser requests from web pages are not allowed.');
      }
    }
    if (encodedDotSegment(String(req.url).split('?')[0])) return rejectEarly(req, res, p, 400, 'infinitykeys_path', 'That path is not allowed.');
    // On this Mac anyone may ask whether InfinityKeys is here; the profile and counters need the universal key.
    // From the network it needs a key and says nothing more than "ok".
    if (p === '/health' && !remote) {
      const token = presentedToken(req);
      const extra = {};
      const challenge = req.headers['x-infinitykeys-challenge'];
      const wantProof = typeof challenge === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(challenge);
      // Public probes stay cheap: decrypt the vault only for a universal-key request or a CLI proof.
      if (!token && !wantProof) return json(res, 200, { ok: true, name: 'InfinityKeys' });
      const data = readVault();
      const full = token && universalSecrets(data).some(k => safeEqual(token, k));
      if (wantProof && data.settings?.universalKey) {
        extra['X-InfinityKeys-Proof'] = crypto.createHmac('sha256', data.settings.universalKey).update(`infinitykeys-gateway-health-v1:${challenge}`).digest('hex');
      }
      return json(res, 200, { ok: true, name: 'InfinityKeys', ...(full ? { profile: safeProfileId(), ...stats } : {}) }, extra);
    }
    // Per-source bad-auth cool-off (defense in depth). It throttles BAD logins only: a request that authenticates
    // with a valid key is never refused because of it, so a stray script on the same address cannot lock the
    // owner's own agents out. (Keys are long and random, so guessing through the cool-off is not a realistic path;
    // the cool-off keeps a flood cheap and quiet.)
    const src = req.socket?.remoteAddress || 'unknown';
    if (!remote && p === '/infinitykeys/approval' && req.method === 'POST' && req.headers[APPROVAL_HEADER]) return signedApproval(req, res, src);
    const nowT = now();
    const af = authFailures.get(src);
    const cooling = !!(af && af.cooldownUntil && nowT < af.cooldownUntil);
    const rateLimited = () => json(res, 429, { error: { type: 'infinitykeys_rate_limit', message: 'Too many failed authentication attempts. Try again in a minute.' } });
    if (cooling && !presentedToken(req)) { stats.blocked++; return rateLimited(); }   // nothing to check: refuse cheaply
    let data = readVault();
    const principal = authenticate(req, data, remote);
    // Universal keys 2 and 3: everything below sees that key's own fallback chain, and never reaches past it on its own.
    if (principal.slot > 1) data = { ...data, chain: chainHolder(data, principal.slot).chain || [], chainOnly: principal.slot };
    if (principal.honey) {
      // A planted canary was just presented. Alert the owner, audit it, and answer with the SAME
      // generic 401 a wrong key gets — the caller must not learn this was a tripwire.
      stats.blocked++;                       // counts as a failed login; the response below stays identical to a wrong key's
      let info = null;
      try { info = vault.recordHoneyTrigger(principal.honey.id, src); } catch {}
      const last = lastHoneyAlert.get(principal.honey.id) || 0;
      if (nowT - last > 60_000) {
        lastHoneyAlert.set(principal.honey.id, nowT);
        log({ type: 'honey_triggered', id: principal.honey.id, label: principal.honey.label, source: src, count: info?.triggerCount ?? 0 });
        appendAudit({ event: 'honey_token_triggered', agent: 'honey', agentLabel: `Honey token: ${principal.honey.label}`, ok: false, status: 401, reason: 'planted canary presented', path: p, source: src });
      }
      if (cooling) return rateLimited();
      return json(res, 401, { error: { type: 'infinitykeys_auth', message: 'Use your InfinityKeys universal key or a unique key.' } });
    }
    if (principal.error && cooling) { stats.blocked++; return rateLimited(); }   // a refused login while cooling off (audited once, when it started)
    if (principal.error) {
      const af2 = authFailures.get(src) || { count: 0, firstAt: nowT, cooldownUntil: 0 };
      if (nowT - af2.firstAt > AUTH_FAIL_WINDOW_MS) { af2.count = 0; af2.firstAt = nowT; af2.cooldownUntil = 0; }
      af2.count++;
      const coolingStarts = af2.count >= AUTH_FAIL_THRESHOLD && !(af2.cooldownUntil > nowT);
      if (af2.count >= AUTH_FAIL_THRESHOLD) af2.cooldownUntil = nowT + AUTH_COOLDOWN_MS;
      authFailures.set(src, af2);
      if (authFailures.size > 10_000) {
        for (const [k, v] of authFailures) if (!v.cooldownUntil || nowT >= v.cooldownUntil) authFailures.delete(k);
      }
      // Every failed login counts as blocked and is audited with its reason and source. The presented key is
      // never recorded. Per-source volume is bounded by the cool-off, which is itself audited once when it starts.
      stats.blocked++;
      appendAudit({ event: 'blocked', agentLabel: principal.label || 'unauthenticated', ok: false, status: 401,
        reason: { missing: 'no_key', bad: 'bad_key' }[principal.error] || principal.error, path: p, source: src });
      if (coolingStarts) appendAudit({ event: 'blocked', agentLabel: 'unauthenticated', ok: false, status: 429, reason: 'auth_cooldown', path: p, source: src });
      const msg = principal.error === 'local_only' ? `The universal key only works on this ${process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'PC' : 'computer'}. From another machine use the network access key (InfinityKeys → Universal Key → Network access) or a scoped agent key.`
        : principal.error === 'revoked' ? `Unique key "${principal.label}" was revoked.`
        : principal.error === 'expired' ? `Unique key "${principal.label}" has expired.` : 'Use your InfinityKeys universal key or a unique key.';
      return json(res, 401, { error: { type: 'infinitykeys_auth', message: msg } });
    }
    // A good request does not clear the count of bad ones: it expires with its window.
    const master = !!principal.master;
    if (!remote && principal.master && (principal.slot ?? 1) === 1 && !principal.testPrompt
      && p !== '/health' && p !== '/infinitykeys/test-prompt' && p !== '/infinitykeys/approval' && p !== '/infinitykeys/stats'
      && req.headers['x-infinitykeys-agent'] !== 'monitor') {
      recordLegacyUniversal(req);
      if (!res.headersSent) {
        res.setHeader('Deprecation', 'true');
        res.setHeader('X-InfinityKeys-Warning', universalKeyMigrationNotice());
      }
    }
    if (p === '/infinitykeys/test-prompt' && req.method === 'POST') {
      if (!master || remote || req.headers.origin) return json(res, 403, { error: { message: 'Local test access required.' } });
      const ticket = String(req.headers['x-infinitykeys-test-ticket'] || '');
      const pinnedTest = testTickets.get(ticket);
      testTickets.delete(ticket);
      if (!pinnedTest || pinnedTest.expires < now()) return json(res, 403, { error: { type: 'infinitykeys_test_expired', message: 'Test request expired.' } });
      return forward(req, res, 'openai', '/chat/completions', { ...principal, testPrompt: true, agent: 'test-prompt', agentLabel: 'Provider test' }, data, { pinnedTest });
    }
    if (p.startsWith(LOCAL_DSH_PREFIX)) return handleLocalDsh(req, res, p, data, master, remote);
    if (p === LOCAL_VIDEO_TEXT_PATH) return handleLocalVideoText(req, res, data, master, remote);
    if (p === LOCAL_IMAGE_LABELS_PATH) return handleLocalImageLabels(req, res, data, master, remote);
    if (p === LOCAL_IMAGE_TEXT_PATH) return handleLocalImageText(req, res, data, master, remote);
    if (p === LOCAL_TRANSCRIBE_PATH) return handleLocalTranscription(req, res, data, master, remote);
    if (p === LOCAL_SPEECH_PATH) return handleLocalSpeech(req, res, data, master, remote);
    if (LOCAL_PIPELINE_PATHS.has(p)) return handleLocalPipeline(req, res, p, data, principal, remote);
    if (p === '/health') return json(res, 200, { ok: true });

    // Approvals are only taken from a signed request (above), never from the holder of a key.
    if (p === '/infinitykeys/approval' && req.method === 'POST') {
      return json(res, 403, { approved: false, reason: 'This approval request was not signed. Restart the agent so it loads the current InfinityKeys MCP server.', error: { message: 'Approvals must be signed by the InfinityKeys MCP server.' } });
    }
    if (p === '/infinitykeys/stats') {
      if (!master) return json(res, 403, { error: { message: 'Only the universal key can read gateway stats.' } });
      const usage = legacyUniversalUsage();
      return json(res, 200, { ...stats, cooldowns: [...cooldown.entries()].map(([id, until]) => ({ id, until })), ...resilience.snapshot(),
        legacyUniversal: { retirementDate: usage.retirementDate, affectedCount: usage.affectedIntegrations.length, affectedIntegrations: usage.affectedIntegrations } });
    }
    const geminiList = /^\/gemini\/v1(beta|alpha)?\/models\/?$/.test(p);
    if ((p === '/v1/models' || geminiList) && req.method === 'GET') {
      const sk = principal.scoped;
      if (sk?.client === 'agent-workspace' && (!workspaces.get(sk.id) || !isLoopbackAddress(req.socket.remoteAddress))) {
        return json(res, 403, { error: { type: 'infinitykeys_workspace_closed', message: 'This key belongs to the Agent Workspace and only works while InfinityKeys is running a chat with it.' } });
      }
      const byId = new Map(data.keys.map(k => [k.id, k]));
      const chain = data.chain.map(c => ({ ...c, key: byId.get(c.keyId) })).filter(c => c.key)
        .filter(c => !sk?.providers?.length || sk.providers.includes(c.key.provider))
        .filter(c => !sk?.models?.length || modelAllowed(sk.models, c.model || getProvider(c.key.provider)?.defaultModel));
      const list = [{ id: 'auto', object: 'model', owned_by: 'infinitykeys' },
        ...ALIASES.filter(a => a !== EXPLICIT_ALIAS || resolveAlias(a, data).some(c => {
          if (!master && !data.chain.some(x => x.keyId === c.key.id) && !sk?.providers?.includes(c.key.provider)) return false;
          if (sk?.providers?.length && !sk.providers.includes(c.key.provider)) return false;
          if (sk?.models?.length && !modelAllowed(sk.models, c.model)) return false;
          return !sk?.tier || tierAllows(sk.tier, tierClass(c.key.provider, c.model, data.settings.pricingOverrides));
        })).map(a => ({ id: a, object: 'model', owned_by: 'infinitykeys' })),
        ...(data.settings.combos || []).filter(c => master || c.targets?.some(t => data.chain.some(x => x.keyId === t.keyId) || sk?.providers?.includes(byId.get(t.keyId)?.provider)))
          .map(c => ({ id: c.name, object: 'model', owned_by: 'infinitykeys', infinitykeys_combo: true })),
        ...chain.map(c => ({ id: c.model || 'auto', object: 'model', owned_by: c.key.provider, ...(master ? { infinitykeys_key: c.key.name } : {}) }))];
      if (geminiList) {
        // Gemini's model list shape. Names a Google key would also take (gemini-*) are sent to Google as they are.
        const seen = new Set();
        return json(res, 200, { models: list.filter(m => !seen.has(m.id) && seen.add(m.id)).map(m => ({ name: `models/${m.id}`, displayName: m.id,
          description: m.owned_by === 'infinitykeys' ? (m.infinitykeys_combo ? 'InfinityKeys combo' : m.id === 'auto' ? 'InfinityKeys fallback chain' : 'InfinityKeys smart-routing alias') : `${m.owned_by} via InfinityKeys`,
          supportedGenerationMethods: ['generateContent', 'streamGenerateContent', 'countTokens'] })) });
      }
      return json(res, 200, { object: 'list', data: list });
    }
    const connectionPath = /^\/connect\/([a-f0-9]{32})\/v1(\/.*)$/.exec(p);
    if (connectionPath) {
      const connection = connectionFor(connectionPath[1]);
      if (!master || remote || !connection || connection.expires < now()) return json(res, 403, { error: { message: 'Reconnect this client in InfinityKeys.' } });
      const target = data.keys.find(k => k.id === connection.keyId && !isRetired(k));
      if (!target) return json(res, 403, { error: { message: 'The selected provider key is no longer available.' } });
      // Setup routes stay on their selected provider. They never inherit the ordinary chain.
      const isolated = { ...data, keys: [target], chain: [{ keyId: target.id, model: connection.model }], chainOnly: true,
        settings: { ...data.settings, routes: {}, combos: [], cache: { enabled: false } } };
      const clientPrincipal = { ...principal, agent: `setup-${connection.client}`, agentLabel: connection.client,
        onCompletion: () => {
          if (connection.connected) return;
          if (req.method !== 'POST' || !/^\/(chat\/completions|responses|completions)$/.test(connectionPath[2])) return;
          connection.connected = true; clientConnections.set(connectionPath[1], connection);
          try { vault.mutate(d => { if (d.settings.agentConnections?.[connectionPath[1]]) d.settings.agentConnections[connectionPath[1]].connected = true; }); } catch {}
        }
      };
      return forward(req, res, 'openai', connectionPath[2], clientPrincipal, isolated);
    }
    if (p.startsWith('/anthropic/')) return forward(req, res, 'anthropic', p.slice('/anthropic'.length) + url.search, principal, data);
    if (p.startsWith('/deepseek/')) {
      // DeepSeek Harness (dsh): DEEPSEEK_BASE_URL=<gateway>/deepseek. Uploads are refused so dsh sends images inline
      // (an uploaded file would belong to one provider account, and failover would lose it).
      const sub = p.slice('/deepseek'.length);
      if (/^\/v1\/files(\/|$)/.test(sub)) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'InfinityKeys does not keep uploaded files. Send images inline.' } });
      if (!isModelRequest('anthropic', req.method, sub)) return json(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'DeepSeek Harness uses /deepseek/v1/messages.' } });
      return forward(req, res, 'anthropic', sub + url.search, principal, data, { dsh: true });
    }
    if (p.startsWith('/gemini/')) return forward(req, res, 'gemini', withoutKeyParam(p.slice('/gemini'.length) + url.search), principal, data);
    if (p.startsWith('/v1/')) return forward(req, res, 'openai', p.slice('/v1'.length) + url.search, principal, data);
    json(res, 404, { error: { message: `Unknown path ${p}` } });
  }

  return {
    stats,
    legacyUniversalUsage,
    resilience: () => resilience.snapshot(),
    resetResilience: (what) => resilience.reset(what),
    /** Lets one unique key in for the Agent Workspace: pick = { mode, keyId?, model?, order?, capabilities?, allowTool?, onServed?, onUsage?, onChunk? }. */
    openWorkspace(keyId, pick) { workspaces.set(keyId, pick); },
    closeWorkspace(keyId) { workspaces.delete(keyId); },
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    prepareClient(client, keyId, model) {
      if (!['opencode', 'hermes'].includes(client)) throw new Error('This client is not supported for setup confirmation.');
      const key = vault.getKey(keyId);
      if (!key || key.status?.state !== 'valid' || isRetired(key) || isDirectNonChatCredential(key) || !model || model === 'auto' || isAlias(model)) throw new Error('Test a validated key and select a model first.');
      vault.mutate(d => {
        const live = new Set(d.keys.filter(k => !isRetired(k)).map(k => k.id));
        const bindings = d.settings.agentConnections || {};
        for (const [id, c] of Object.entries(bindings)) if (!live.has(c.keyId)) { delete bindings[id]; clientConnections.delete(id); }
        d.settings.agentConnections = bindings;
      });
      const existing = Object.entries(vault.getSettings().agentConnections || {}).find(([, c]) => c.client === client && c.keyId === keyId && c.model === model);
      if (existing) return { id: existing[0], baseUrl: `http://127.0.0.1:${server.address().port}/connect/${existing[0]}` };
      for (const [id, connection] of clientConnections) if (connection.expires < now()) clientConnections.delete(id);
      if (Object.keys(vault.getSettings().agentConnections || {}).length >= 100) throw new Error('Too many setup addresses. Disconnect an existing setup before adding another.');
      const id = crypto.randomBytes(16).toString('hex');
      const binding = { client, keyId, model, expires: Number.MAX_SAFE_INTEGER, connected: false };
      clientConnections.set(id, binding);
      vault.mutate(d => { d.settings.agentConnections = { ...(d.settings.agentConnections || {}), [id]: { ...binding } }; });
      return { id, baseUrl: `http://127.0.0.1:${server.address().port}/connect/${id}` };
    },
    listClientConnections() {
      const data = vault.read();
      return Object.entries(data.settings.agentConnections || {}).map(([id, c]) => ({ id, client: c.client, model: c.model, keyId: c.keyId,
        keyName: data.keys.find(k => k.id === c.keyId)?.name || 'Removed key', connected: !!c.connected }));
    },
    revokeClient(id) { clientConnections.delete(id); vault.mutate(d => { if (d.settings.agentConnections) delete d.settings.agentConnections[id]; }); },
    clientStatus(id) { const c = connectionFor(id); return { connected: !!c?.connected, expired: !c || c.expires < now() }; },
    async testPrompt(keyId, model, { prompt = 'Reply with the single word: ready', maxTokens = 16, timeoutMs = 90000 } = {}) {
      if (!server?.listening) return { gatewayStatus: 'stopped' };
      const chosen = String(model || '').trim();
      if (!chosen || chosen === 'auto' || isAlias(chosen) || findCombo(vault.getSettings().combos, chosen)) return { modelUnavailable: true };
      const key = vault.getKey(keyId);
      if (!canTestPrompt(key) || isRetired(key)) return { notValidated: true };
      const ticket = crypto.randomBytes(32).toString('hex');
      testTickets.set(ticket, { keyId: key.id, model: chosen, expires: now() + 30000 });
      const start = now();
      try {
        const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${server.address().port}/infinitykeys/test-prompt`, {
          method: 'POST', signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
          headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json', 'x-infinitykeys-test-ticket': ticket },
          body: JSON.stringify({ model: chosen, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] })
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) return { status: response.status, reason: body.error?.reason || body.error?.type || '', retryAfter: response.headers.get('retry-after') || '' };
        return { reply: String(body.choices?.[0]?.message?.content || ''), provider: response.headers.get('x-infinitykeys-provider') || '', keyName: response.headers.get('x-infinitykeys-key') || '', model: body.model || chosen, latencyMs: now() - start, attempts: Number(response.headers.get('x-infinitykeys-attempts')),
          usage: { tokensIn: Number(body.usage?.prompt_tokens) || 0, tokensOut: Number(body.usage?.completion_tokens) || 0 } };
      } catch (e) { return e?.name === 'TimeoutError' ? { timedOut: true } : { gatewayStatus: 'unreachable' }; }
      finally { testTickets.delete(ticket); }
    },
    /**
     * One streamed request to one key, for the response speed test. The answer is read and thrown away; only the
     * sample comes back. signal: the owner cancelled. discard(): the app was locked or the profile changed.
     */
    async speedTest(keyId, model, { prompt, maxTokens, timeoutMs, signal, speed = {} }) {
      if (!server?.listening) return { reason: 'gateway_stopped' };
      const key = vault.read().keys.find(k => k.id === keyId);
      if (!model || model === 'auto' || isAlias(model) || findCombo(vault.getSettings().combos, model)) return { reason: 'no_model' };
      if (!canTestPrompt(key) || isRetired(key)) return { reason: 'not_valid' };
      const ticket = crypto.randomBytes(32).toString('hex');
      let sample = null; let got; const arrived = new Promise(r => { got = r; });
      speed.onSample = s => { sample = s; got(); };
      testTickets.set(ticket, { keyId: key.id, model, expires: now() + 30000, speed });
      const stop = new AbortController();
      const onAbort = () => stop.abort();
      if (signal?.aborted) stop.abort(); else signal?.addEventListener('abort', onAbort, { once: true });
      const limit = setTimeout(() => { speed.stopped = 'timeout'; stop.abort(); }, timeoutMs);
      let sent = false; let reason = '';
      try {
        if (stop.signal.aborted) return { reason: 'cancelled' };
        sent = true;
        const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${server.address().port}/infinitykeys/test-prompt`, {
          method: 'POST', signal: stop.signal,
          headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json', 'x-infinitykeys-test-ticket': ticket },
          body: JSON.stringify({ model, stream: true, stream_options: { include_usage: true }, [key.provider === 'openai' ? 'max_completion_tokens' : 'max_tokens']: maxTokens, messages: [{ role: 'user', content: prompt }] })
        });
        if (response.ok) { for await (const _ of response.body) { /* not kept */ } }
        else { const j = await response.json().catch(() => ({})); reason = String(j.error?.reason || j.error?.type || ''); }
      } catch { if (!stop.signal.aborted) reason = 'interrupted'; }
      finally { clearTimeout(limit); signal?.removeEventListener('abort', onAbort); testTickets.delete(ticket); }
      // After a cancel the gateway notices the closed connection a moment later.
      if (sent && !sample && stop.signal.aborted) await Promise.race([arrived, new Promise(r => { setTimeout(r, 1000).unref?.(); })]);
      return { sample, reason };
    },
    setApprover(fn) { approver = fn; },
    setUi(u) { ui = u; },
    get port() { return server?.address()?.port ?? null; },
    get running() { return !!server?.listening; },
    /** Addresses actually listening, 127.0.0.1 first. */
    get hosts() { return servers.filter(s => s.server.listening).map(s => s.host); },
    listenErrors: [],
    /** Listen on 127.0.0.1, plus (network mode) each verified Tailscale address in extraHosts on the same port. */
    async start(port, { extraHosts = [] } = {}) {
      const mk = () => http.createServer((req, res) => handle(req, res).catch(e => {
        if (!res.headersSent) json(res, e.status || 500, { error: { message: e.message } }, e.status === 413 ? { Connection: 'close' } : {}); else res.destroy();
      }));
      const listen = (srv, p, host) => new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(p, host, () => { srv.removeListener('error', reject); resolve(srv.address().port); }); });
      server = mk();
      const bound = await listen(server, port, '127.0.0.1');
      servers = [{ host: '127.0.0.1', server }];
      this.listenErrors = [];
      for (const host of [...new Set(extraHosts)].filter(h => h && !isLoopbackAddress(h))) {
        if (!canBindRemoteHost(host)) { this.listenErrors.push({ host, error: 'unencrypted' }); continue; }
        const srv = mk();
        try { await listen(srv, bound, host); servers.push({ host, server: srv }); }
        catch (e) { this.listenErrors.push({ host, error: e.code || e.message }); }
      }
      return bound;
    },
    /** Stops listening at once. Replies under way get graceMs to finish; after that they are cut off. */
    async stop({ graceMs = 2000 } = {}) {
      flushPerformance();
      const all = servers; servers = [];
      const closed = Promise.all(all.map(s => new Promise(r => s.server.close(() => r()))));
      // A connection whose reply has just ended stays open for the client's next request, so idle ones are closed again and again.
      const idle = setInterval(() => { for (const s of all) s.server.closeIdleConnections(); }, 50);
      const cut = setTimeout(() => { for (const s of all) s.server.closeAllConnections(); }, graceMs);
      await closed;
      clearInterval(idle); clearTimeout(cut);
    }
  };
}

/**
 * Ask the running InfinityKeys app (through its gateway) to approve a raw-secret
 * read. Resolves { approved, reason }. Denies if the app isn't running.
 */
export async function requestApproval({ port, info, timeoutMs = 75_000, fetchImpl = fetch }) {
  try {
    const nonce = crypto.randomBytes(24).toString('base64url');
    const body = JSON.stringify({ ...info, nonce, at: Date.now() });
    const r = await fetchSameOrigin(fetchImpl, `http://127.0.0.1:${port}/infinitykeys/approval`, {
      method: 'POST', headers: { [APPROVAL_HEADER]: approvalMac('request', body), 'Content-Type': 'application/json' },
      body, signal: AbortSignal.timeout(timeoutMs)
    });
    const { text: answerText, truncated } = await readResponseText(r.body, MAX_APPROVAL_RESPONSE_BYTES);
    let j = {};
    if (!truncated) { try { j = JSON.parse(answerText) || {}; } catch {} }
    const reason = j.reason || j.error?.message || `HTTP ${r.status}`;
    if (!(r.ok && j.approved === true)) return { approved: false, reason };
    // "Approved" is believed only when it is signed for this very request.
    const action = APPROVAL_ACTIONS.includes(info.action) ? info.action : 'read_secret';
    if (!macMatches(j.mac, 'answer', nonce, true, action, String(info.keyId || ''))) {
      return { approved: false, reason: 'The answer did not come from this InfinityKeys vault. Update or restart the InfinityKeys app, and check what is using its gateway port.' };
    }
    return { approved: true, reason };
  } catch (e) {
    return { approved: false, reason: e.name === 'TimeoutError' ? 'timed out' : 'The InfinityKeys app is not running, so nobody can approve the request.' };
  }
}

function safeProfileId() { try { return profileId(); } catch { return 'default'; } }
