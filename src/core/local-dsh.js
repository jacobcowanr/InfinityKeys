// An explicit DSH route that uses only the pinned, installed Ollama model and sends no provider secret.
import { anthropicToOpenAIRequest, openAIToAnthropicResponse } from './translate.js';
import { validLocalModelName, localModelCompletion } from './local-models.js';

export const LOCAL_DSH_PREFIX = '/deepseek-local/';
export const LOCAL_DSH_BODY_LIMIT = 256 * 1024;

export function localDshPath(model) {
  if (!validLocalModelName(model)) throw new Error('Provide the exact installed Ollama model name, including its tag.');
  return LOCAL_DSH_PREFIX + Buffer.from(model).toString('base64url');
}

export function parseLocalDshPath(path) {
  const match = /^\/deepseek-local\/([A-Za-z0-9_-]{1,172})\/v1\/messages(\/count_tokens)?$/.exec(path);
  if (!match) return null;
  const model = Buffer.from(match[1], 'base64url').toString('utf8');
  if (!validLocalModelName(model) || Buffer.from(model).toString('base64url') !== match[1]) return null;
  return { model, countTokens: !!match[2] };
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const textOnly = (value, toolResult = false) => typeof value === 'string' ||
  (Array.isArray(value) && value.every(b => object(b) && (b.type === 'text' && typeof b.text === 'string' ||
    (!toolResult && ['thinking', 'redacted_thinking', 'tool_addition', 'tool_removal'].includes(b.type)) ||
    (!toolResult && b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string' && object(b.input)) ||
    (!toolResult && b.type === 'tool_result' && typeof b.tool_use_id === 'string' && textOnly(b.content ?? '', true)))));

export function planLocalDsh(body, model) {
  if (!object(body) || !Array.isArray(body.messages) || !body.messages.length || body.messages.length > 192 ||
      (body.system !== undefined && !textOnly(body.system, true)) ||
      !body.messages.every(m => object(m) && ['system', 'user', 'assistant'].includes(m.role) && textOnly(m.content)) ||
      (body.tools != null && (!Array.isArray(body.tools) || body.tools.length > 64))) {
    throw new Error('Local DSH accepts a bounded text conversation and function tools, not files or images.');
  }
  const maxTokens = Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0 ? Math.min(body.max_tokens, 1024) : 1024;
  const out = anthropicToOpenAIRequest({ ...body, model, stream: false, max_tokens: maxTokens }, model, { dsh: true });
  // Ollama implements reasoning_effort=none for models with optional thinking. Preserve the output budget for tool arguments.
  out.reasoning_effort = 'none';
  if (!out.messages.length) throw new Error('Local DSH needs at least one text message.');
  return out;
}

export async function runLocalDsh(plan, { signal, fetchImpl } = {}) {
  const result = await localModelCompletion(plan, { signal, fetchImpl });
  const choice = result?.choices?.[0];
  if (!object(choice?.message) || (choice.message.role != null && choice.message.role !== 'assistant') ||
      !['stop', 'tool_calls', 'length'].includes(choice.finish_reason)) throw new Error('The local model did not return a usable reply.');
  const calls = choice.message.tool_calls ?? [];
  if (!Array.isArray(calls) || calls.length > 16 || (calls.length && choice.finish_reason === 'length'))
    throw new Error('The local model did not complete its tool calls.');
  const allowed = new Set((plan.tools || []).map(t => t.function.name));
  const ids = new Set();
  for (const call of calls) {
    const { id, function: f } = call ?? {};
    let args;
    try { args = JSON.parse(f?.arguments || '{}'); } catch { throw new Error('The local model returned invalid tool arguments.'); }
    if (!object(args) || !allowed.has(f?.name) || (id && ids.has(id))) throw new Error('The local model returned an unknown or invalid tool call.');
    if (id) ids.add(id);
  }
  if (choice.finish_reason === 'tool_calls' && !calls.length) throw new Error('The local model did not complete its tool calls.');
  return openAIToAnthropicResponse(result, plan.model);
}
