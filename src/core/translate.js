// Anthropic Messages <-> OpenAI Chat Completions translation for the gateway's /anthropic route.
// With it, an Anthropic client (Claude Code, the Anthropic SDKs) can be served by any OpenAI-compatible key
// in the fallback chain: Groq, DeepSeek, OpenRouter, OmniRoute, a local Ollama... Text, images, tools and
// streaming are translated. Extended-thinking blocks are dropped (they need Anthropic's signatures).
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const STOP_REASON = { stop: 'end_turn', length: 'max_tokens', tool_calls: 'tool_use', function_call: 'tool_use', content_filter: 'refusal' };
const msgId = () => `msg_ik${crypto.randomBytes(12).toString('hex')}`;

/** Text of a string or of an array of Anthropic content blocks (text blocks only). */
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(b => b?.type === 'text').map(b => b.text || '').join('\n');
}

/** An Anthropic image block as an OpenAI image part, or null. */
function imagePart(b) {
  const s = b?.source || {};
  if (s.type === 'base64' && s.data) return { type: 'image_url', image_url: { url: `data:${s.media_type || 'image/png'};base64,${s.data}` } };
  if (s.type === 'url' && s.url) return { type: 'image_url', image_url: { url: s.url } };
  return null;
}

/** User-side blocks (text, image, document) as OpenAI content: a string when it is text only. */
function userContent(blocks) {
  const parts = [];
  for (const b of blocks) {
    if (b?.type === 'text') parts.push({ type: 'text', text: b.text || '' });
    else if (b?.type === 'image') { const p = imagePart(b); if (p) parts.push(p); }
    else if (b?.type === 'document') {
      const s = b.source || {};
      parts.push({ type: 'text', text: s.type === 'text' ? String(s.data || '') : `[${b.title || 'document'} not sent: this provider takes text and images only]` });
    }
  }
  if (!parts.length) return '';
  return parts.every(p => p.type === 'text') ? parts.map(p => p.text).join('\n') : parts;
}

/** A tool_result block's content as text for an OpenAI tool message (images are described, not sent). */
function toolResultText(b) {
  const c = b.content;
  let text = typeof c === 'string' ? c : Array.isArray(c)
    ? c.map(x => (x?.type === 'text' ? x.text || '' : x?.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n') : '';
  if (b.is_error) text = `Error: ${text}`;
  return text || (b.is_error ? 'Error' : '');
}

// DeepSeek Harness asks for up to 256K output tokens; most OpenAI-compatible providers refuse a limit above their
// model's, so a limit this large is left out and the provider uses its own.
const DSH_MAX_TOKENS = 32768;

/**
 * An Anthropic Messages request body as an OpenAI Chat Completions body for `model`.
 * Server tools without an input schema (web search, code execution...) are left out: an OpenAI provider can't run them.
 * DeepSeek's dialect (dsh: true) is understood too: system messages inside the history, tool_addition / tool_removal
 * blocks (every tool is sent up front instead, defer_loading is dropped), thinking / output_config and dsh_* fields.
 */
export function anthropicToOpenAIRequest(body = {}, model = body.model, { dsh = false } = {}) {
  const messages = [];
  const system = textOf(body.system);
  if (system) messages.push({ role: 'system', content: system });
  for (const m of Array.isArray(body.messages) ? body.messages : []) {
    const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
    if (m.role === 'system') {
      const t = textOf(blocks);
      if (t) messages.push({ role: 'system', content: t });
      continue;
    }
    if (m.role === 'assistant') {
      const text = blocks.filter(b => b?.type === 'text').map(b => b.text || '').join('');
      const calls = blocks.filter(b => b?.type === 'tool_use').map(b => ({ id: b.id, type: 'function',
        function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      if (!text && !calls.length) continue;
      messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      // Tool results answer the assistant's tool calls, so they come first, as tool messages, then the rest of the turn.
      for (const b of blocks.filter(x => x?.type === 'tool_result')) messages.push({ role: 'tool', tool_call_id: b.tool_use_id, content: toolResultText(b) });
      const content = userContent(blocks.filter(x => x?.type !== 'tool_result'));
      if (content && (typeof content !== 'string' || content.trim())) messages.push({ role: 'user', content });
    }
  }
  const out = { model, messages };
  if (body.max_tokens != null && !(dsh && Number(body.max_tokens) > DSH_MAX_TOKENS)) out.max_tokens = body.max_tokens;
  for (const k of ['temperature', 'top_p']) if (body[k] != null) out[k] = body[k];
  if (Array.isArray(body.stop_sequences) && body.stop_sequences.length) out.stop = body.stop_sequences.slice(0, 4);
  const tools = (Array.isArray(body.tools) ? body.tools : []).filter(t => t?.name && t.input_schema)
    .map(t => ({ type: 'function', function: { name: t.name, ...(t.description ? { description: t.description } : {}), parameters: t.input_schema } }));
  if (tools.length) {
    out.tools = tools;
    const tc = body.tool_choice;
    if (tc?.type === 'any') out.tool_choice = 'required';
    else if (tc?.type === 'tool' && tc.name) out.tool_choice = { type: 'function', function: { name: tc.name } };
    else if (tc?.type === 'none') out.tool_choice = 'none';
    if (tc?.disable_parallel_tool_use) out.parallel_tool_calls = false;
  }
  if (body.stream) { out.stream = true; out.stream_options = { include_usage: true }; }
  return out;
}

/** Parse a tool call's JSON arguments; text that isn't JSON is kept under "raw" rather than lost. */
function parseArgs(s) {
  if (!s) return {};
  try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v }; } catch { return { raw: String(s) }; }
}

/** An OpenAI Chat Completions response as an Anthropic Messages response, reported as `model` (the model the client asked for). */
export function openAIToAnthropicResponse(r = {}, model = r.model) {
  const choice = r.choices?.[0] || {};
  const msg = choice.message || {};
  const content = [];
  const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(p => p?.text || '').join('') : '';
  if (text) content.push({ type: 'text', text });
  for (const c of msg.tool_calls || []) {
    if (c?.function?.name) content.push({ type: 'tool_use', id: c.id || `toolu_ik${crypto.randomBytes(8).toString('hex')}`, name: c.function.name, input: parseArgs(c.function.arguments) });
  }
  if (!content.length) content.push({ type: 'text', text: '' });
  const usage = r.usage || {};
  return { id: msgId(), type: 'message', role: 'assistant', model, content,
    stop_reason: content.some(b => b.type === 'tool_use') ? 'tool_use' : STOP_REASON[choice.finish_reason] || 'end_turn', stop_sequence: null,
    usage: { input_tokens: usage.prompt_tokens || 0, output_tokens: usage.completion_tokens || 0 } };
}

/** An upstream OpenAI-style error body as an Anthropic error body (keeps the provider's message). */
export function openAIErrorToAnthropic(text, status) {
  let message = '';
  try { const j = JSON.parse(String(text || '')); message = j?.error?.message || (typeof j?.error === 'string' ? j.error : '') || j?.message || ''; } catch {}
  const type = status === 401 ? 'authentication_error' : status === 403 ? 'permission_error' : status === 404 ? 'not_found_error'
    : status === 429 ? 'rate_limit_error' : status === 400 || status === 422 ? 'invalid_request_error' : status === 529 ? 'overloaded_error' : 'api_error';
  return { type: 'error', error: { type, message: message || String(text || '').slice(0, 500) || `Provider returned HTTP ${status}` } };
}

const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * Streaming: turns an OpenAI Chat Completions SSE stream into Anthropic Messages SSE events.
 * feed() takes raw upstream bytes and returns the Anthropic text to send; end() returns the closing events.
 */
const MAX_STREAM_EVENT_BYTES = 2 * 1024 * 1024;
const MAX_STREAM_TOOL_BYTES = 512 * 1024;
const MAX_STREAM_TOOLS = 64;

export class OpenAIToAnthropicStream {
  constructor(model) {
    this.model = model; this.buf = ''; this.started = false; this.finished = false;
    this.decoder = new StringDecoder('utf8');
    this.index = -1; this.textOpen = false;
    this.tools = new Map();
    this.toolBytes = 0;
    this.stop = null; this.inTokens = 0; this.outTokens = 0;
  }

  start() {
    if (this.started) return '';
    this.started = true;
    return sse('message_start', { type: 'message_start', message: { id: msgId(), type: 'message', role: 'assistant', model: this.model,
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } });
  }

  closeText() {
    if (!this.textOpen) return '';
    this.textOpen = false;
    return sse('content_block_stop', { type: 'content_block_stop', index: this.index });
  }

  fail(message) {
    if (this.finished) return '';
    this.finished = true;
    this.tools.clear();
    this.buf = '';
    return this.start() + this.closeText() + sse('error', { type: 'error', error: { type: 'api_error', message } });
  }

  trackTool(tc) {
    if (!tc || typeof tc !== 'object') return false;
    const oi = tc.index ?? 0;
    if (!Number.isInteger(oi) || oi < 0 || oi >= MAX_STREAM_TOOLS) return false;
    let target = this.tools.get(oi);
    if (!target) {
      target = { id: '', name: '', args: '' };
      this.tools.set(oi, target);
    }
    for (const [field, value] of [['id', tc.id], ['name', tc.function?.name], ['args', tc.function?.arguments]]) {
      if (value == null || value === '') continue;
      if (typeof value !== 'string') return false;
      if (field === 'id') {
        if (value.length > 256 || /[\p{Cc}\p{Cf}]/u.test(value) || (target.id && target.id !== value)) return false;
        target.id = value;
      } else if (field === 'name') {
        if (target.name === value) continue;
        if (target.name.length + value.length > 256 || /[\s\p{Cc}\p{Cf}]/u.test(value)) return false;
        target.name += value;
      } else {
        this.toolBytes += Buffer.byteLength(value);
        if (this.toolBytes > MAX_STREAM_TOOL_BYTES) return false;
        target.args += value;
      }
    }
    return true;
  }

  chunk(j) {
    let out = this.start();
    if (j.usage) { this.inTokens = j.usage.prompt_tokens ?? this.inTokens; this.outTokens = j.usage.completion_tokens ?? this.outTokens; }
    if (j.error) {
      const message = j.error.message || (typeof j.error === 'string' ? j.error : 'The provider stream failed.');
      return out + this.fail(message);
    }
    const choice = j.choices?.[0];
    if (!choice) return out;
    const d = choice.delta || {};
    if (typeof d.content === 'string' && d.content) {
      if (!this.textOpen) {
        this.index++; this.textOpen = true;
        out += sse('content_block_start', { type: 'content_block_start', index: this.index, content_block: { type: 'text', text: '' } });
      }
      out += sse('content_block_delta', { type: 'content_block_delta', index: this.index, delta: { type: 'text_delta', text: d.content } });
    }
    if (d.tool_calls != null && (!Array.isArray(d.tool_calls) || !d.tool_calls.every(tc => this.trackTool(tc)))) {
      return out + this.fail('The provider returned invalid or oversized streamed tool calls. No tool calls were forwarded.');
    }
    if (choice.finish_reason) this.stop = STOP_REASON[choice.finish_reason] || 'end_turn';
    return out;
  }

  feed(bytes) {
    if (this.finished) return '';
    this.buf += ArrayBuffer.isView(bytes) ? this.decoder.write(bytes) : String(bytes);
    let out = '';
    let m;
    while ((m = this.buf.match(/\r?\n\r?\n/))) {
      const ev = this.buf.slice(0, m.index); this.buf = this.buf.slice(m.index + m[0].length);
      if (Buffer.byteLength(ev) > MAX_STREAM_EVENT_BYTES) return out + this.fail('The provider sent an oversized stream event.');
      const data = ev.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n').trim();
      if (!data) continue;
      if (data === '[DONE]') { this.buf = ''; return out + this.end(); }
      let j; try { j = JSON.parse(data); } catch { return out + this.fail('The provider sent an invalid stream event.'); }
      if (!j || typeof j !== 'object' || Array.isArray(j)) return out + this.fail('The provider sent an invalid stream event.');
      out += this.chunk(j);
      if (this.finished) return out;
    }
    return Buffer.byteLength(this.buf) > MAX_STREAM_EVENT_BYTES ? out + this.fail('The provider sent an oversized stream event.') : out;
  }

  end() {
    if (this.finished) return '';
    if (this.buf.trim() || this.decoder.end()) return this.fail('The provider stream ended with an incomplete event.');
    // OpenAI can interleave several tool arguments. Messages clients expect contiguous blocks.
    // Buffer only tools, validate the entire batch, then emit complete blocks in tool-index order.
    const tools = [];
    if (this.tools.size) {
      if (!['tool_use', 'end_turn'].includes(this.stop)) return this.fail('The provider did not finish its tool calls.');
      const ids = new Set();
      for (const [, tool] of [...this.tools].sort(([a], [b]) => a - b)) {
        const id = tool.id || `toolu_ik${crypto.randomBytes(8).toString('hex')}`;
        let input;
        try { input = JSON.parse(tool.args || '{}'); } catch { return this.fail('The provider sent incomplete tool arguments.'); }
        if (!tool.name || !input || typeof input !== 'object' || Array.isArray(input) || ids.has(id))
          return this.fail('The provider sent invalid tool arguments or duplicate call IDs.');
        ids.add(id);
        tools.push({ id, name: tool.name, input });
      }
    }
    this.finished = true;
    let out = this.start() + this.closeText();
    for (const { id, name, input } of tools) {
      const index = ++this.index;
      out += sse('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id, name, input: {} } });
      out += sse('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } });
      out += sse('content_block_stop', { type: 'content_block_stop', index });
    }
    this.tools.clear();
    out += sse('message_delta', { type: 'message_delta', delta: { stop_reason: tools.length ? 'tool_use' : this.stop || 'end_turn', stop_sequence: null },
      usage: { input_tokens: this.inTokens, output_tokens: this.outTokens } });
    out += sse('message_stop', { type: 'message_stop' });
    return out;
  }
}

/** A whole Anthropic message as the stream events a streaming client expects (for providers that ignore stream: true). */
export function anthropicMessageToSse(msg) {
  let out = sse('message_start', { type: 'message_start', message: { ...msg, content: [], stop_reason: null, usage: { input_tokens: msg.usage?.input_tokens || 0, output_tokens: 0 } } });
  msg.content.forEach((b, index) => {
    if (b.type === 'tool_use') {
      out += sse('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      out += sse('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input ?? {}) } });
    } else {
      out += sse('content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      if (b.text) out += sse('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: b.text } });
    }
    out += sse('content_block_stop', { type: 'content_block_stop', index });
  });
  out += sse('message_delta', { type: 'message_delta', delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: msg.usage?.output_tokens || 0 } });
  return out + sse('message_stop', { type: 'message_stop' });
}

/** Rough token count for /v1/messages/count_tokens when the request is served by translation (no Anthropic key to ask). */
export function estimateInputTokens(body = {}) {
  const chars = JSON.stringify({ s: body.system ?? '', m: body.messages ?? [], t: body.tools ?? [] }).length;
  return Math.max(1, Math.ceil(chars / 4));
}
