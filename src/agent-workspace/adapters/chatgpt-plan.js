// A model from the person's own ChatGPT plan, asked straight from this app: never through the gateway, and with no paid key to fall back on.
// https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
// Not in createHarnesses(): it isn't an engine to pick, it is what a ChatGPT model uses.
import { planFailure, responseFailure } from '../chatgpt-errors.js';
import { HarnessError } from '../harness-error.js';
import { sseReader } from '../live-text.js';
import { toolSession } from './chat.js';

const ENDPOINT = 'https://api.openai.com/v1/responses', SPACE = 'infinitykeys';

const parts = c => (typeof c === 'string' ? c : c.map(p => (p.type === 'image_url' ? { type: 'input_image', image_url: p.image_url.url } : { type: 'input_text', text: p.text })));
/** The conversation in OpenAI's shape. A turn of the model's own (items) goes back exactly as it came, encrypted thinking included. */
const input = messages => messages.filter(m => m.role !== 'system').flatMap(m => {
  if (m.role === 'tool') return [{ type: 'function_call_output', call_id: m.tool_call_id, output: m.content }];
  if (m.items) return m.items;
  return m.content?.length ? [{ role: m.role, content: parts(m.content) }] : [];
});
// strict: false, because Responses would otherwise turn a tool's optional settings into required ones.
const toolSpace = tools => ({ type: 'namespace', name: SPACE, description: 'Tools InfinityKeys runs on this computer for the owner.', tools: tools.map(t => ({ type: 'function', ...t.function, strict: false })) });

async function ask(ctx, messages, tools, emit, signal) {
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n');
  const body = JSON.stringify(ctx.guard({ model: ctx.model, store: false, stream: true, input: input(messages), ...(system && { instructions: system }), ...(tools.length && { tools: [toolSpace(tools)] }) }));
  const send = async force => {
    let t; try { t = await ctx.token({ force }); } catch (e) { throw new HarnessError(['signin-again', 'consent'].includes(e.code) ? 'chatgpt-signin' : 'chatgpt-error', e.message); }
    try { return await ctx.fetchImpl(ENDPOINT, { method: 'POST', redirect: 'error', signal, body, headers: { Authorization: `Bearer ${t.accessToken}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' } }); }
    catch (e) { if (signal.aborted) throw e; throw new HarnessError('chatgpt-error', 'OpenAI could not be reached. Try again.'); }
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);   // the only thing ever sent twice, and only before any answer began
  if (!res.ok) throw await responseFailure(res);

  const requestId = res.headers.get('openai-request-id') || res.headers.get('x-request-id') || '', fail = code => planFailure({ code, requestId });
  const read = sseReader(); let text = '', at = null, items = [], done = null;
  const say = e => { if (!e.delta) return; const t = (text && e.output_index !== at ? '\n\n' : '') + e.delta; at = e.output_index; text += t; emit({ type: 'text', text: t }); };
  try {
    for await (const chunk of res.body) for (const e of read(chunk)) {
      if (e.type === 'response.output_text.delta' || e.type === 'response.refusal.delta') say(e);
      else if (e.type === 'response.output_item.done') items.push(e.item);
      else if (e.type === 'response.completed') done = e.response || {};
      else if (e.type === 'response.failed' || e.type === 'response.incomplete' || e.type === 'error') throw fail(e.response?.error?.code || e.error?.code || e.code);
    }
  } catch (e) { if (signal.aborted) return { text, calls: [], stopped: true }; throw e instanceof HarnessError ? e : fail(); }
  if (!done) throw fail();

  if (!items.length && Array.isArray(done.output)) items = done.output;
  ctx.onServed?.({ provider: 'chatgpt-plan', model: done.model || ctx.model });
  if (done.usage) ctx.onUsage?.({ tokensIn: done.usage.input_tokens || 0, tokensOut: done.usage.output_tokens || 0 });
  const calls = items.filter(i => i?.type === 'function_call');
  if (calls.some(c => c.namespace !== SPACE || !tools.length)) throw fail();   // only the tools the owner allowed here
  return { text, items, calls: calls.map(c => ({ id: c.call_id, function: { name: c.name, arguments: c.arguments } })) };
}

export function chatgptPlanAdapter() {
  const capabilities = { streaming: true, tools: true, images: true };
  return {
    api: 1, id: 'chatgpt-plan', name: 'ChatGPT plan', capabilities,
    /** ctx: { broker, model, token({ force }), guard(body), onServed?, onUsage?, fetchImpl? } */
    async start(ctx) { return toolSession({ ctx: { fetchImpl: fetch, ...ctx }, ask, capabilities }); },
  };
}
