// The default engine, and the one that is always there: InfinityKeys' own chat, straight through the local gateway.
// Nothing extra to install and no separate program, so it works the same on every computer.
import { HarnessError } from '../harness-error.js';
import { sseReader } from '../live-text.js';
import { fetchSameOrigin } from '../../core/net.js';

const ROUNDS = 40;
const content = (text, images = []) => (images.length ? [{ type: 'text', text }, ...images.map(i => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))] : text);

async function ask(ctx, messages, tools, emit, signal) {
  const res = await fetchSameOrigin(fetch, `${ctx.gatewayUrl}/v1/chat/completions`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.key}` },
    body: JSON.stringify({ model: 'auto', stream: true, messages, ...(tools.length ? { tools } : {}) }) });
  if (!res.ok) {
    const e = (await res.json().catch(() => null))?.error || {};
    throw Object.assign(new HarnessError(e.type || e.code || `http_${res.status}`, e.message || `The gateway answered ${res.status}.`), { kind: e.kind });
  }
  const calls = []; let text = '';
  const TEXT_MAX = 2 * 1024 * 1024;
  const say = t => { if (t) { if (text.length + String(t).length > TEXT_MAX) throw new HarnessError('too-large', 'The model returned too much text.'); text += t; emit({ type: 'text', text: t }); } };
  const takeCall = (c, idx) => {
    if (!Number.isInteger(idx) || idx < 0 || idx > 31) throw new HarnessError('bad_answer', 'The model returned an invalid tool call.');
    const at = calls[idx] ||= { id: '', type: 'function', function: { name: '', arguments: '' } };
    if (c.id) at.id = c.id;
    if (c.function?.name) at.function.name += c.function.name;
    if (c.function?.arguments) at.function.arguments += c.function.arguments;
    if (at.function.name.length > 200 || at.function.arguments.length > 1_000_000) throw new HarnessError('too-large', 'The model returned too much tool data.');
  };
  if (!/event-stream/.test(res.headers.get('content-type') || '')) {
    const m = (await res.json().catch(() => null))?.choices?.[0]?.message; if (!m) throw new HarnessError('bad_answer', 'The model did not return an answer.');
    say(m.content);
    for (const [i, c] of (m.tool_calls || []).entries()) takeCall(c, c.index ?? i);
    return { text, calls: calls.filter(Boolean) };
  }
  const read = sseReader();
  try {
    for await (const chunk of res.body) for (const e of read(chunk)) {
      if (e?.error) throw new HarnessError(e.error.type || 'model_error', e.error.message || 'The model stopped with an error.');
      const d = e?.choices?.[0]?.delta; if (typeof d?.content === 'string') say(d.content);
      for (const c of d?.tool_calls || []) takeCall(c, c.index ?? 0);
    }
  } catch (e) { if (signal?.aborted) return { text, calls: [], stopped: true }; throw e; }
  return { text, calls: calls.filter(Boolean) };
}

/** One conversation: asks the model, runs the tools it calls, and asks again. ask() may return items, the model's own output, to be sent back unchanged. */
export function toolSession({ ctx, ask, capabilities }) {
  let alive = true; const life = new AbortController();
  return {
    get alive() { return alive; }, capabilities,
    async stop() { alive = false; life.abort(); },
    async prompt({ history, text, images = [], system, emit, signal }) {
      if (!alive) throw new HarnessError('stopped', 'The agent was stopped.');
      const stop = AbortSignal.any([life.signal, ...(signal ? [signal] : [])]);
      const messages = [...(system ? [{ role: 'system', content: system }] : []), ...history.map(m => ({ role: m.role, content: content(m.text, m.role === 'user' ? m.images : []) })), { role: 'user', content: content(text, images) }];
      let tools = ctx.broker.definitions().map(d => ({ type: 'function', function: { name: d.name, description: d.description, parameters: d.inputSchema } })), all = '';
      for (let round = 0; round < ROUNDS; round++) {
        let r;
        try { r = await ask(ctx, messages, tools, emit, stop); } catch (e) {
          if (stop.aborted) return { text: all, stopped: true };
          if (e.code === 'infinitykeys_capability' && /tools/.test(e.kind || '') && round === 0 && tools.length) { tools = []; emit({ type: 'note', code: 'no-tools' }); continue; }
          throw e instanceof HarnessError ? e : new HarnessError('gateway', 'The local gateway did not answer.');
        }
        all += (all && r.text ? '\n\n' : '') + r.text;
        if (r.stopped || stop.aborted) return { text: all, stopped: true };
        if (!r.calls.length) return { text: all, stopped: false };
        const calls = r.calls.map((c, i) => ({ id: c.id || `call_${round}_${i}`, type: 'function', function: { name: c.function?.name || '', arguments: c.function?.arguments || '{}' } }));
        messages.push({ role: 'assistant', content: r.text || null, tool_calls: calls, ...(r.items && { items: r.items }) });
        for (const c of calls) {
          let args = null; try { args = JSON.parse(c.function.arguments); } catch {}
          const out = args ? await ctx.broker.call(c.function.name, args, { signal: stop }) : { text: 'The tool request was not valid JSON.' };
          messages.push({ role: 'tool', tool_call_id: c.id, content: out.text });
        }
        if (stop.aborted) return { text: all, stopped: true };
        if (all) emit({ type: 'text', text: '\n\n' });
      }
      throw new HarnessError('too_many_steps', 'The agent took too many steps without finishing. Try a smaller request.');
    },
  };
}

export function chatAdapter() {
  const capabilities = { streaming: true, tools: true, images: true };
  return {
    api: 1, id: 'chat', name: 'InfinityKeys chat', capabilities,
    async check() { return { state: 'ready', code: 'built-in', version: null, detail: '' }; },
    async start(ctx) { return toolSession({ ctx, ask, capabilities }); },
  };
}
