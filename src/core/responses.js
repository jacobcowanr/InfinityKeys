// OpenAI Responses API <-> Chat Completions translation for the gateway's /v1/responses route.
// Codex CLI only speaks the Responses API, which almost no provider but OpenAI serves. With this, a Responses
// request can be answered by any chat key in the fallback chain: text, images, function tools, custom (freeform)
// tools and streaming are translated. Tools a chat provider can't run (web search, file search, hosted MCP,
// tool namespaces) are left out, and reasoning items are dropped (they need OpenAI's encrypted state).
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const rid = (p) => `${p}_ik${crypto.randomBytes(12).toString('hex')}`;

/** Text of a Responses content value: a string, or an array of input_text / output_text / text / refusal parts. */
function partsText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(p => (['input_text', 'output_text', 'text'].includes(p?.type) ? p.text || '' : p?.type === 'refusal' ? p.refusal || '' : ''))
    .filter(Boolean).join('\n');
}

/** User content as chat content: a string when it is text only, otherwise text and image parts. */
function userContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const p of content) {
    if (['input_text', 'output_text', 'text'].includes(p?.type)) parts.push({ type: 'text', text: p.text || '' });
    else if (p?.type === 'input_image') {
      const url = typeof p.image_url === 'string' ? p.image_url : p.image_url?.url;
      if (url) parts.push({ type: 'image_url', image_url: { url, ...(p.detail && p.detail !== 'auto' ? { detail: p.detail } : {}) } });
      else parts.push({ type: 'text', text: '[image not sent: only inline or linked images can be translated]' });
    } else if (p?.type === 'input_file') {
      parts.push({ type: 'text', text: `[${p.filename || 'file'} not sent: this provider takes text and images only]` });
    }
  }
  if (!parts.length) return '';
  return parts.every(p => p.type === 'text') ? parts.map(p => p.text).join('\n') : parts;
}

/** A tool output (string, or an array of content parts) as text for a chat tool message. */
function outputText(o) {
  if (typeof o === 'string') return o;
  if (Array.isArray(o)) return o.map(p => (['input_text', 'output_text', 'text'].includes(p?.type) ? p.text || '' : p?.type === 'input_image' ? '[image]' : '')).filter(Boolean).join('\n');
  return o == null ? '' : JSON.stringify(o);
}

/** Can this request be answered through chat at all? previous_response_id needs OpenAI's stored conversation. */
export function responsesTranslatable(body) {
  return !!body && typeof body === 'object' && !body.previous_response_id && !body.conversation;
}

/**
 * A Responses request body as a Chat Completions body for `model`.
 * Returns { body, custom } where custom is the set of tool names that were custom (freeform) tools: a chat
 * provider calls them as functions with a single "input" string, and the reply turns them back into custom calls.
 */
export function responsesToChatRequest(body = {}, model = body.model) {
  const system = [];
  if (typeof body.instructions === 'string' && body.instructions) system.push(body.instructions);
  const messages = [];
  const custom = new Set((Array.isArray(body.tools) ? body.tools : []).filter(t => t?.type === 'custom' && t.name).map(t => t.name));
  // Consecutive assistant text and tool calls belong to one chat assistant message.
  const assistant = () => {
    const last = messages.at(-1);
    if (last?.role === 'assistant' && !last._closed) return last;
    const m = { role: 'assistant', content: null }; messages.push(m); return m;
  };
  const addCall = (id, name, args) => { const a = assistant(); (a.tool_calls ||= []).push({ id, type: 'function', function: { name, arguments: args } }); };
  const input = typeof body.input === 'string' ? [{ type: 'message', role: 'user', content: body.input }] : Array.isArray(body.input) ? body.input : [];
  for (const it of input) {
    const type = it?.type || (it?.role ? 'message' : '');
    if (type === 'message') {
      if (it.role === 'system' || it.role === 'developer') { const t = partsText(it.content); if (t) system.push(t); continue; }
      if (it.role === 'assistant') {
        const t = partsText(it.content);
        if (!t) continue;
        const a = assistant();
        if (a.tool_calls) { a._closed = true; messages.push({ role: 'assistant', content: t }); } else a.content = (a.content || '') + t;
        continue;
      }
      const c = userContent(it.content);
      if (c && (typeof c !== 'string' || c.trim())) messages.push({ role: 'user', content: c });
    } else if (type === 'function_call') {
      addCall(it.call_id || it.id, it.name, typeof it.arguments === 'string' ? it.arguments : JSON.stringify(it.arguments ?? {}));
    } else if (type === 'custom_tool_call') {
      addCall(it.call_id || it.id, it.name, JSON.stringify({ input: String(it.input ?? '') }));
    } else if (type === 'function_call_output' || type === 'custom_tool_call_output') {
      const last = messages.at(-1); if (last?.role === 'assistant') last._closed = true;
      messages.push({ role: 'tool', tool_call_id: it.call_id, content: outputText(it.output) });
    }
    // reasoning, item_reference, web_search_call, local_shell_call ... have no chat equivalent: dropped.
  }
  for (const m of messages) delete m._closed;
  const out = { model, messages: [...(system.length ? [{ role: 'system', content: system.join('\n\n') }] : []), ...messages.filter(m => m.content != null || m.tool_calls || m.role !== 'assistant')] };

  const tools = [];
  for (const t of Array.isArray(body.tools) ? body.tools : []) {
    if (t?.type === 'function' && t.name) {
      tools.push({ type: 'function', function: { name: t.name, ...(t.description ? { description: t.description } : {}),
        parameters: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} } } });
    } else if (t?.type === 'custom' && t.name) {
      const fmt = t.format?.type === 'grammar' ? ` The input must follow this ${t.format.syntax || ''} grammar:\n${String(t.format.definition || '').slice(0, 8000)}` : '';
      tools.push({ type: 'function', function: { name: t.name, description: `${t.description || ''}${fmt}`.trim(),
        parameters: { type: 'object', properties: { input: { type: 'string', description: 'The raw input for this tool.' } }, required: ['input'] } } });
    }
  }
  if (tools.length) {
    out.tools = tools;
    const tc = body.tool_choice;
    if (tc === 'none' || tc === 'required' || tc === 'auto') out.tool_choice = tc;
    else if ((tc?.type === 'function' || tc?.type === 'custom') && tc.name) out.tool_choice = { type: 'function', function: { name: tc.name } };
    if (typeof body.parallel_tool_calls === 'boolean') out.parallel_tool_calls = body.parallel_tool_calls;
  }
  if (body.max_output_tokens != null) out.max_tokens = body.max_output_tokens;
  for (const k of ['temperature', 'top_p']) if (body[k] != null) out[k] = body[k];
  const fmt = body.text?.format;
  if (fmt?.type === 'json_schema' && fmt.schema) out.response_format = { type: 'json_schema', json_schema: { name: fmt.name || 'output', schema: fmt.schema, ...(fmt.strict != null ? { strict: fmt.strict } : {}) } };
  else if (fmt?.type === 'json_object') out.response_format = { type: 'json_object' };
  if (body.stream) { out.stream = true; out.stream_options = { include_usage: true }; }
  return { body: out, custom };
}

/** Parse a custom tool's {"input": "..."} arguments back to its raw input (text that isn't that shape is passed as-is). */
function customInput(args) {
  try { const v = JSON.parse(args || '{}'); if (v && typeof v.input === 'string') return v.input; } catch {}
  return String(args || '');
}

function usageOf(u = {}) {
  const i = u.prompt_tokens || 0; const o = u.completion_tokens || 0;
  return { input_tokens: i, input_tokens_details: { cached_tokens: u.prompt_tokens_details?.cached_tokens || 0 },
    output_tokens: o, output_tokens_details: { reasoning_tokens: u.completion_tokens_details?.reasoning_tokens || 0 }, total_tokens: u.total_tokens || i + o };
}

function envelope(id, model, extra = {}) {
  return { id, object: 'response', created_at: Math.floor(Date.now() / 1000), status: 'in_progress', model, output: [],
    error: null, incomplete_details: null, usage: null, ...extra };
}

function callItem(id, callId, name, args, custom) {
  return custom.has(name)
    ? { type: 'custom_tool_call', id, call_id: callId, name, input: customInput(args), status: 'completed' }
    : { type: 'function_call', id, call_id: callId, name, arguments: args || '{}', status: 'completed' };
}

/** A Chat Completions response as a Responses API response, reported as `model` (the model the client asked for). */
export function chatToResponsesResponse(r = {}, model = r.model, custom = new Set()) {
  const choice = r.choices?.[0] || {};
  const msg = choice.message || {};
  const output = [];
  const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(p => p?.text || '').join('') : '';
  if (text) output.push({ type: 'message', id: rid('msg'), status: 'completed', role: 'assistant', content: [{ type: 'output_text', text, annotations: [] }] });
  for (const c of msg.tool_calls || []) {
    if (c?.function?.name) output.push(callItem(rid('fc'), c.id || rid('call'), c.function.name, c.function.arguments, custom));
  }
  const incomplete = choice.finish_reason === 'length';
  return envelope(rid('resp'), model, { status: incomplete ? 'incomplete' : 'completed', output, usage: usageOf(r.usage),
    ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}) });
}

/**
 * Streaming: turns a Chat Completions SSE stream into Responses API stream events
 * (response.created, output_item.added / done, output_text.delta, function_call_arguments.delta, response.completed).
 */
export class ChatToResponsesStream {
  constructor(model, custom = new Set()) {
    this.model = model; this.custom = custom; this.buf = ''; this.decoder = new StringDecoder('utf8'); this.seq = 0;
    this.id = rid('resp'); this.started = false; this.finished = false;
    this.items = [];                  // output items in order (finished form)
    this.text = null;                 // open message item: { index, id, text }
    this.calls = new Map();           // chat tool_call index -> { index, id, callId, name, args }
    this.finish = null; this.usage = {};
  }

  ev(type, data) { return `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: this.seq++, ...data })}\n\n`; }

  start() {
    if (this.started) return '';
    this.started = true;
    const r = envelope(this.id, this.model);
    return this.ev('response.created', { response: r }) + this.ev('response.in_progress', { response: r });
  }

  closeText() {
    const t = this.text; if (!t) return '';
    this.text = null;
    const item = { type: 'message', id: t.id, status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: t.text, annotations: [] }] };
    this.items[t.index] = item;
    return this.ev('response.output_text.done', { item_id: t.id, output_index: t.index, content_index: 0, text: t.text })
      + this.ev('response.content_part.done', { item_id: t.id, output_index: t.index, content_index: 0, part: { type: 'output_text', text: t.text, annotations: [] } })
      + this.ev('response.output_item.done', { output_index: t.index, item });
  }

  closeCalls() {
    let out = '';
    for (const c of this.calls.values()) {
      if (c.done) continue;
      c.done = true;
      const item = callItem(c.id, c.callId, c.name, c.args, this.custom);
      this.items[c.index] = item;
      if (item.type === 'function_call') out += this.ev('response.function_call_arguments.done', { item_id: c.id, output_index: c.index, arguments: item.arguments });
      else out += this.ev('response.custom_tool_call_input.done', { item_id: c.id, output_index: c.index, input: item.input });
      out += this.ev('response.output_item.done', { output_index: c.index, item });
    }
    return out;
  }

  chunk(j) {
    let out = this.start();
    if (j.usage) this.usage = j.usage;
    if (j.error) {
      this.finished = true;
      const message = j.error.message || (typeof j.error === 'string' ? j.error : 'The provider stream failed.');
      return out + this.ev('response.failed', { response: envelope(this.id, this.model, { status: 'failed', error: { code: 'server_error', message } }) });
    }
    const choice = j.choices?.[0];
    if (!choice) return out;
    const d = choice.delta || {};
    if (typeof d.content === 'string' && d.content) {
      if (!this.text) {
        const index = this.items.length; this.items.push(null);
        this.text = { index, id: rid('msg'), text: '' };
        out += this.ev('response.output_item.added', { output_index: index, item: { type: 'message', id: this.text.id, status: 'in_progress', role: 'assistant', content: [] } })
          + this.ev('response.content_part.added', { item_id: this.text.id, output_index: index, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
      }
      this.text.text += d.content;
      out += this.ev('response.output_text.delta', { item_id: this.text.id, output_index: this.text.index, content_index: 0, delta: d.content });
    }
    for (const tc of Array.isArray(d.tool_calls) ? d.tool_calls : []) {
      if (!tc || typeof tc !== 'object') continue;
      const ci = tc.index ?? 0;
      let c = this.calls.get(ci);
      if (!c) {
        out += this.closeText();
        const index = this.items.length; this.items.push(null);
        c = { index, id: rid('fc'), callId: tc.id || rid('call'), name: tc.function?.name || '', args: '' };
        this.calls.set(ci, c);
        const isCustom = this.custom.has(c.name);
        out += this.ev('response.output_item.added', { output_index: index, item: isCustom
          ? { type: 'custom_tool_call', id: c.id, call_id: c.callId, name: c.name, input: '', status: 'in_progress' }
          : { type: 'function_call', id: c.id, call_id: c.callId, name: c.name, arguments: '', status: 'in_progress' } });
      } else if (tc.function?.name && !c.name) c.name = tc.function.name;
      const args = tc.function?.arguments;
      if (args) {
        c.args += args;
        // A custom tool's input is the "input" field of these arguments: sent whole when the call finishes.
        if (!this.custom.has(c.name)) out += this.ev('response.function_call_arguments.delta', { item_id: c.id, output_index: c.index, delta: args });
      }
    }
    if (choice.finish_reason) this.finish = choice.finish_reason;
    return out;
  }

  feed(bytes) {
    if (this.finished) return '';
    this.buf += ArrayBuffer.isView(bytes) ? this.decoder.write(bytes) : String(bytes);   // the decoder keeps a character cut in two until the rest arrives
    if (this.buf.length > 1024 * 1024) { this.finished = true; this.buf = ''; return this.ev('response.failed', { response: envelope(this.id, this.model, { status: 'failed', error: { code: 'server_error', message: 'The provider stream exceeded the size limit.' } }) }); }
    let out = ''; let m;
    while ((m = this.buf.match(/\r?\n\r?\n/))) {
      const block = this.buf.slice(0, m.index); this.buf = this.buf.slice(m.index + m[0].length);
      const data = block.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('');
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
    const out = this.start() + this.closeText() + this.closeCalls();
    const incomplete = this.finish === 'length';
    const r = envelope(this.id, this.model, { status: incomplete ? 'incomplete' : 'completed', output: this.items.filter(Boolean), usage: usageOf(this.usage),
      ...(incomplete ? { incomplete_details: { reason: 'max_output_tokens' } } : {}) });
    return out + this.ev(incomplete ? 'response.incomplete' : 'response.completed', { response: r });
  }
}

/** A whole Responses response as the stream events a streaming client expects (for providers that ignore stream: true). */
export function responsesToSse(resp) {
  let seq = 0;
  const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`;
  const start = { ...resp, status: 'in_progress', output: [], usage: null };
  let out = ev('response.created', { response: start }) + ev('response.in_progress', { response: start });
  resp.output.forEach((item, i) => {
    if (item.type === 'message') {
      const text = item.content?.[0]?.text || '';
      out += ev('response.output_item.added', { output_index: i, item: { ...item, status: 'in_progress', content: [] } })
        + ev('response.content_part.added', { item_id: item.id, output_index: i, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } })
        + (text ? ev('response.output_text.delta', { item_id: item.id, output_index: i, content_index: 0, delta: text }) : '')
        + ev('response.output_text.done', { item_id: item.id, output_index: i, content_index: 0, text })
        + ev('response.content_part.done', { item_id: item.id, output_index: i, content_index: 0, part: item.content[0] });
    } else {
      out += ev('response.output_item.added', { output_index: i, item: { ...item, status: 'in_progress', ...(item.type === 'function_call' ? { arguments: '' } : { input: '' }) } });
      if (item.type === 'function_call') out += ev('response.function_call_arguments.done', { item_id: item.id, output_index: i, arguments: item.arguments });
    }
    out += ev('response.output_item.done', { output_index: i, item });
  });
  return out + ev(resp.status === 'incomplete' ? 'response.incomplete' : 'response.completed', { response: resp });
}
