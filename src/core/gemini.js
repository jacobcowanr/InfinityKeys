// Gemini API (generateContent) <-> OpenAI Chat Completions translation for the gateway's /gemini route.
// With it, a Gemini client (Gemini CLI, Google's @google/genai SDK, plain REST) can be served by any
// OpenAI-compatible key in the fallback chain. Google keys get the request as it was sent.
// Text, images, function calling, JSON output and streaming are translated. Google-only tools
// (Google Search, code execution, URL context) and thinking settings are left out for other providers.
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const FINISH = { stop: 'STOP', length: 'MAX_TOKENS', content_filter: 'SAFETY', tool_calls: 'STOP', function_call: 'STOP' };
const METHODS = ['generateContent', 'streamGenerateContent', 'countTokens'];

/**
 * A Gemini model path, e.g. /v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse, or null.
 * stream: the streaming method; sse: answered as server-sent events (otherwise a JSON array, as Google does).
 */
export function parseGeminiPath(subPath = '') {
  const [p, q = ''] = String(subPath).split('?');
  const m = p.match(/^\/(v1beta|v1alpha|v1)\/models\/([^/:]+):([A-Za-z]+)$/);
  if (!m) return null;
  let model;
  try { model = decodeURIComponent(m[2]); } catch { return null; }
  const query = new URLSearchParams(q);
  query.delete('key');   // a key in the URL is never forwarded
  return { version: m[1], model, method: m[3], translatable: METHODS.includes(m[3]),
    stream: m[3] === 'streamGenerateContent', sse: query.get('alt') === 'sse', query: query.toString() };
}

/** The same Gemini path for another model (for Google keys when the client asked for auto, an alias or a combo). */
export function geminiPathFor(g, model) {
  return `/${g.version}/models/${encodeURIComponent(model || g.model)}:${g.method}${g.query ? `?${g.query}` : ''}`;
}

/** A path without a ?key= parameter (it would carry the caller's key to Google, and into logs). */
export function withoutKeyParam(subPath = '') {
  const [p, q] = String(subPath).split('?');
  if (q == null) return p;
  const query = new URLSearchParams(q); query.delete('key');
  const s = query.toString();
  return s ? `${p}?${s}` : p;
}

/** Gemini's OpenAPI-style schema (types in capitals, nullable, propertyOrdering) as plain JSON Schema. */
export function toJsonSchema(s) {
  if (Array.isArray(s)) return s.map(toJsonSchema);
  if (!s || typeof s !== 'object') return s;
  const out = {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'nullable' || k === 'propertyOrdering' || k === 'example') continue;
    if (k === 'format' && v === 'enum') continue;
    if (k === 'type' && typeof v === 'string') { if (v !== 'TYPE_UNSPECIFIED') out.type = v.toLowerCase(); continue; }
    if (k === 'properties' && v && typeof v === 'object') { out.properties = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, toJsonSchema(x)])); continue; }
    out[k] = typeof v === 'object' ? toJsonSchema(v) : v;
  }
  return out;
}

const partsOf = (c) => (Array.isArray(c?.parts) ? c.parts : typeof c === 'string' ? [{ text: c }] : Array.isArray(c) ? c : []);

/** A Gemini inline image or file as an OpenAI content part (other media are described, not sent). */
function mediaPart(p) {
  const d = p.inlineData || p.inline_data;
  if (d?.data) {
    const mime = d.mimeType || d.mime_type || 'application/octet-stream';
    return /^image\//.test(mime) ? { type: 'image_url', image_url: { url: `data:${mime};base64,${d.data}` } }
      : { type: 'text', text: `[${mime} attachment not sent: this provider takes text and images only]` };
  }
  const f = p.fileData || p.file_data;
  if (f?.fileUri || f?.file_uri) {
    const mime = f.mimeType || f.mime_type || '';
    const uri = f.fileUri || f.file_uri;
    return /^image\//.test(mime) && /^https:/.test(uri) ? { type: 'image_url', image_url: { url: uri } }
      : { type: 'text', text: `[file ${uri} not sent: this provider can't read Gemini files]` };
  }
  return null;
}

/** A functionResponse's payload as tool-message text: a lone string field as itself, anything else as JSON. */
function responseText(r) {
  const v = r?.response;
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length === 1 && typeof v[keys[0]] === 'string') return keys[0] === 'error' ? `Error: ${v.error}` : v[keys[0]];
    return JSON.stringify(v);
  }
  return v == null ? '' : String(v);
}

/** A Gemini generateContent request body as an OpenAI Chat Completions body for `model`. */
export function geminiToOpenAIRequest(body = {}, model, { stream = false } = {}) {
  const messages = [];
  const sys = partsOf(body.systemInstruction ?? body.system_instruction).map(p => p?.text || '').filter(Boolean).join('\n');
  if (sys) messages.push({ role: 'system', content: sys });
  // Gemini ids function calls optionally; OpenAI needs one on every call and its result. Results are matched by id,
  // else by name to the oldest unanswered call of that name.
  let n = 0;
  const open = [];   // { id, name } calls still waiting for a result
  for (const c of Array.isArray(body.contents) ? body.contents : []) {
    const parts = partsOf(c);
    if (c?.role === 'model') {
      const text = parts.filter(p => typeof p?.text === 'string' && !p.thought).map(p => p.text).join('');
      const calls = [];
      for (const p of parts) {
        const fc = p?.functionCall || p?.function_call;
        if (!fc?.name) continue;
        const id = String(fc.id || `call_ik${++n}`);
        calls.push({ id, type: 'function', function: { name: fc.name, arguments: JSON.stringify(fc.args ?? {}) } });
        open.push({ id, name: fc.name });
      }
      const m = { role: 'assistant', content: text || (calls.length ? null : '') };
      if (calls.length) m.tool_calls = calls;
      messages.push(m);
      continue;
    }
    const content = [];
    for (const p of parts) {
      const fr = p?.functionResponse || p?.function_response;
      if (fr) {
        let i = fr.id ? open.findIndex(o => o.id === fr.id) : -1;
        if (i < 0) i = open.findIndex(o => o.name === fr.name);
        const id = i >= 0 ? open.splice(i, 1)[0].id : String(fr.id || `call_ik${++n}`);
        messages.push({ role: 'tool', tool_call_id: id, content: responseText(fr) });
      } else if (typeof p?.text === 'string') {
        if (!p.thought) content.push({ type: 'text', text: p.text });
      } else if (p?.executableCode) {
        content.push({ type: 'text', text: String(p.executableCode.code || '') });
      } else if (p?.codeExecutionResult) {
        content.push({ type: 'text', text: String(p.codeExecutionResult.output || '') });
      } else {
        const mp = p && mediaPart(p); if (mp) content.push(mp);
      }
    }
    if (content.length) {
      messages.push({ role: 'user', content: content.every(x => x.type === 'text') ? content.map(x => x.text).join('\n') : content });
    }
  }

  const out = { model, messages };
  const tools = [];
  for (const t of Array.isArray(body.tools) ? body.tools : []) {
    for (const f of t?.functionDeclarations || t?.function_declarations || []) {
      if (!f?.name) continue;
      const params = f.parametersJsonSchema ?? f.parameters_json_schema ?? (f.parameters ? toJsonSchema(f.parameters) : { type: 'object', properties: {} });
      tools.push({ type: 'function', function: { name: f.name, ...(f.description ? { description: f.description } : {}), parameters: params } });
    }
  }
  if (tools.length) {
    out.tools = tools;
    const fcc = body.toolConfig?.functionCallingConfig || body.tool_config?.function_calling_config || {};
    const mode = String(fcc.mode || '').toUpperCase();
    const allowed = fcc.allowedFunctionNames || fcc.allowed_function_names || [];
    if (mode === 'NONE') out.tool_choice = 'none';
    else if (mode === 'ANY') {
      if (allowed.length) out.tools = tools.filter(t => allowed.includes(t.function.name));
      out.tool_choice = allowed.length === 1 ? { type: 'function', function: { name: allowed[0] } } : 'required';
    }
  }

  const g = body.generationConfig || body.generation_config || {};
  if (g.temperature != null) out.temperature = g.temperature;
  if (g.topP != null) out.top_p = g.topP;
  if (g.maxOutputTokens != null) out.max_tokens = g.maxOutputTokens;
  if (Array.isArray(g.stopSequences) && g.stopSequences.length) out.stop = g.stopSequences;
  if (g.presencePenalty != null) out.presence_penalty = g.presencePenalty;
  if (g.frequencyPenalty != null) out.frequency_penalty = g.frequencyPenalty;
  if (g.seed != null) out.seed = g.seed;
  const schema = g.responseJsonSchema ?? g.response_json_schema ?? (g.responseSchema ? toJsonSchema(g.responseSchema) : null);
  if (schema) out.response_format = { type: 'json_schema', json_schema: { name: 'response', schema } };
  else if (/json/i.test(g.responseMimeType || '')) out.response_format = { type: 'json_object' };
  if (stream) { out.stream = true; out.stream_options = { include_usage: true }; }
  return out;
}

function parseArgs(s) {
  if (!s) return {};
  try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v }; } catch { return { raw: String(s) }; }
}

const usageMeta = (u = {}) => {
  const i = u.prompt_tokens || 0; const o = u.completion_tokens || 0;
  return { promptTokenCount: i, candidatesTokenCount: o, totalTokenCount: u.total_tokens || i + o };
};

/** An OpenAI Chat Completions response as a Gemini GenerateContentResponse, reported as `model`. */
export function openAIToGeminiResponse(r = {}, model = r.model) {
  const choice = r.choices?.[0] || {};
  const msg = choice.message || {};
  const parts = [];
  const thought = msg.reasoning_content || msg.reasoning;
  if (typeof thought === 'string' && thought) parts.push({ text: thought, thought: true });
  const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(p => p?.text || '').join('') : '';
  if (text) parts.push({ text });
  for (const c of msg.tool_calls || []) {
    if (c?.function?.name) parts.push({ functionCall: { id: c.id || `call_ik${crypto.randomBytes(6).toString('hex')}`, name: c.function.name, args: parseArgs(c.function.arguments) } });
  }
  if (!parts.length) parts.push({ text: '' });
  return { candidates: [{ content: { role: 'model', parts }, finishReason: FINISH[choice.finish_reason] || 'STOP', index: 0 }],
    usageMetadata: usageMeta(r.usage), modelVersion: model, responseId: `ik${crypto.randomBytes(8).toString('hex')}` };
}

/** An upstream OpenAI-style error body as a Gemini error body (keeps the provider's message). */
export function openAIErrorToGemini(text, status) {
  let message = '';
  try { const j = JSON.parse(String(text || '')); message = j?.error?.message || (typeof j?.error === 'string' ? j.error : '') || j?.message || ''; } catch {}
  const st = status === 400 || status === 422 ? 'INVALID_ARGUMENT' : status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'PERMISSION_DENIED'
    : status === 404 ? 'NOT_FOUND' : status === 429 ? 'RESOURCE_EXHAUSTED' : status === 503 ? 'UNAVAILABLE' : status === 504 ? 'DEADLINE_EXCEEDED' : 'INTERNAL';
  return { error: { code: status, message: message || String(text || '').slice(0, 500) || `Provider returned HTTP ${status}`, status: st } };
}

const event = (obj) => `data: ${JSON.stringify(obj)}\r\n\r\n`;

/** A whole Gemini response as the server-sent events a streaming client expects. */
export function geminiToSse(resp) { return event(resp); }

/**
 * Streaming: turns an OpenAI Chat Completions SSE stream into Gemini streamGenerateContent events (alt=sse).
 * Text is passed on as it arrives; each function call is sent whole, as Gemini does, once its arguments are complete.
 */
export class OpenAIToGeminiStream {
  constructor(model) {
    this.model = model; this.buf = ''; this.decoder = new StringDecoder('utf8'); this.finished = false; this.sent = false;
    this.calls = new Map();   // OpenAI tool_call index -> { id, name, args }
    this.finish = null; this.usage = null; this.id = `ik${crypto.randomBytes(8).toString('hex')}`;
  }

  chunkOf(parts, extra = {}) {
    this.sent = true;
    return event({ candidates: [{ content: { role: 'model', parts }, index: 0, ...extra }], modelVersion: this.model, responseId: this.id,
      ...(extra.finishReason && this.usage ? { usageMetadata: usageMeta(this.usage) } : {}) });
  }

  chunk(j) {
    if (j.usage) this.usage = j.usage;
    if (j.error) {
      this.finished = true;
      const message = j.error.message || (typeof j.error === 'string' ? j.error : 'The provider stream failed.');
      return event({ error: { code: 500, message, status: 'INTERNAL' } });
    }
    const choice = j.choices?.[0];
    if (!choice) return '';
    const d = choice.delta || {};
    let out = '';
    const thought = d.reasoning_content || d.reasoning;
    if (typeof thought === 'string' && thought) out += this.chunkOf([{ text: thought, thought: true }]);
    if (typeof d.content === 'string' && d.content) out += this.chunkOf([{ text: d.content }]);
    for (const tc of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
      if (!tc || typeof tc !== 'object') continue;
      const i = tc.index ?? 0;
      const c = this.calls.get(i) || { id: '', name: '', args: '' };
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.name += c.name ? '' : tc.function.name;
      if (tc.function?.arguments) c.args += tc.function.arguments;
      this.calls.set(i, c);
    }
    if (choice.finish_reason) this.finish = FINISH[choice.finish_reason] || 'STOP';
    return out;
  }

  feed(bytes) {
    if (this.finished) return '';
    this.buf += ArrayBuffer.isView(bytes) ? this.decoder.write(bytes) : String(bytes);   // the decoder keeps a character cut in two until the rest arrives
    let out = '';
    let m;
    while ((m = this.buf.match(/\r?\n\r?\n/))) {
      const ev = this.buf.slice(0, m.index); this.buf = this.buf.slice(m.index + m[0].length);
      const data = ev.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
      if (!data) continue;
      if (data === '[DONE]') { out += this.end(); continue; }
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (!j || typeof j !== 'object') continue;
      out += this.chunk(j);
      if (this.finished) break;
    }
    return out;
  }

  end() {
    if (this.finished) return '';
    this.finished = true;
    const parts = [...this.calls.values()].filter(c => c.name)
      .map(c => ({ functionCall: { id: c.id || `call_ik${crypto.randomBytes(6).toString('hex')}`, name: c.name, args: parseArgs(c.args) } }));
    if (!parts.length && !this.sent) parts.push({ text: '' });
    return this.chunkOf(parts, { finishReason: this.finish || 'STOP' });
  }
}

/** Rough token count for countTokens when the request is served by translation (no Google key to ask). */
export function estimateGeminiTokens(body = {}) {
  const b = body.generateContentRequest || body;
  const chars = JSON.stringify({ s: b.systemInstruction ?? '', c: b.contents ?? [], t: b.tools ?? [] }).length;
  return Math.max(1, Math.ceil(chars / 4));
}
