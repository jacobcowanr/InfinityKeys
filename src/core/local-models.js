import { request } from 'node:http';
import { IMAGE_MAX_BYTES, imageTextFormat, validateImageTextInput, validLocalImageDimensions } from './local-image-text.js';

export const LOCAL_IMAGE_CAPTION_PATH = '/infinitykeys/media/image-caption';
export const IMAGE_CAPTION_MAX_BYTES = IMAGE_MAX_BYTES;
export const imageCaptionFormat = imageTextFormat;
const HOST = '127.0.0.1';
const PORT = 11434;
const MAX_MODELS = 24;
const MAX_METADATA = 768 * 1024;
const MAX_CAPTION = 8192;
const MODEL_PATTERN = /^(?:[a-z0-9_-]+\/)?[a-z0-9_.-]+:[a-z0-9_.-]+$/i;
const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2]);

export class LocalModelsUnavailable extends Error {}
export class InvalidLocalModel extends Error {}
export class InvalidCaptionImage extends Error {}

const validName = name => typeof name === 'string' && name.length <= 128 && MODEL_PATTERN.test(name) &&
  !/(^|[:._\/-])(?:cloud|remote)([:._\/-]|$)/i.test(name);
const localGGUF = result => result?.details?.format === 'gguf' && ![result, result.details].some(item =>
  ['remote_host', 'remote_model', 'remoteHost', 'remoteModel', 'cloud'].some(key => item[key] != null && item[key] !== false && item[key] !== ''));

async function injectedOllama(fetchImpl, path, body, limit, signal) {
  const response = await fetchImpl(`http://${HOST}:${PORT}${path}`, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal,
    headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) }, body: body ?? undefined
  });
  if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > limit)
    throw new LocalModelsUnavailable('The local Ollama service could not complete the request.');
  const pieces = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new LocalModelsUnavailable('The local Ollama response exceeded its size limit.');
      pieces.push(value);
    }
    return JSON.parse(Buffer.concat(pieces, size).toString('utf8'));
  } finally { await reader.cancel().catch(() => {}); }
}

function ollama(path, { data, limit = MAX_METADATA, signal, fetchImpl } = {}) {
  const body = data ? JSON.stringify(data) : null;
  if (fetchImpl) return injectedOllama(fetchImpl, path, body, limit, signal);
  // Native HTTP to one numeric loopback endpoint; no proxy settings, redirects, auth headers or host from caller.
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: HOST, port: PORT, path, agent: false, signal, method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) }
    }, res => {
      const fail = () => {
        reject(new LocalModelsUnavailable('The local Ollama service could not complete the request.'));
        res.destroy();
      };
      const encoding = res.headers['content-encoding'];
      if (res.statusCode !== 200 || (encoding && encoding !== 'identity') || Number(res.headers['content-length']) > limit)
        return fail();
      const chunks = [];
      let length = 0;
      res.on('data', chunk => {
        length += chunk.length;
        if (length > limit) return fail();
        chunks.push(chunk);
      });
      res.on('error', fail);
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks, length).toString('utf8'))); }
        catch { fail(); }
      });
    });
    req.on('error', () => {
      if (signal?.aborted) reject(signal.reason);
      else reject(new LocalModelsUnavailable('Ollama is not reachable on this computer at 127.0.0.1:11434.'));
    });
    req.end(body);
  });
}

function bounded(signal, milliseconds) {
  const timeout = AbortSignal.timeout(milliseconds);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function installed(signal, fetchImpl) {
  const result = await ollama('/api/tags', { signal, fetchImpl });
  if (!Array.isArray(result?.models)) throw new LocalModelsUnavailable('Ollama did not return a local model list.');
  const selected = new Map();
  for (const item of result.models) {
    if (!localGGUF(item) || !validName(item.name) || !Number.isSafeInteger(item.size) || item.size < 1 ||
        (item.model !== undefined && item.model !== item.name)) continue;
    selected.set(item.name, { name: item.name, sizeBytes: item.size });
  }
  return selected;
}

async function inspect(name, signal, fetchImpl) {
  const data = await ollama('/api/show', { data: { model: name, verbose: false }, signal, fetchImpl });
  if (!localGGUF(data) || !Array.isArray(data.capabilities) || data.capabilities.includes('cloud')) return null;
  // Cloud stubs can have tags but lack the model's numeric local GGUF metadata.
  if (!data.model_info || typeof data.model_info['general.architecture'] !== 'string' ||
      !Number.isFinite(data.model_info['general.parameter_count']) || data.model_info['general.parameter_count'] <= 0)
    return null;
  return { vision: data.capabilities.includes('vision'), tools: data.capabilities.includes('tools') };
}

export async function listLocalModels({ signal, fetchImpl } = {}) {
  signal?.throwIfAborted();
  const timer = bounded(signal, 8000);
  const available = [...(await installed(timer, fetchImpl)).values()].sort((a, b) => a.name.localeCompare(b.name));
  const models = available.slice(0, MAX_MODELS);
  for (let start = 0; start < models.length; start += 4) {
    await Promise.all(models.slice(start, start + 4).map(async (model, index) => {
      const status = await inspect(model.name, timer, fetchImpl);
      models[start + index] = status && { ...model, ...status };
    }));
  }
  return Object.defineProperty(models.filter(Boolean), "truncated", { value: available.length > MAX_MODELS });
}

export async function inspectLocalModel(model, { signal, fetchImpl } = {}) {
  signal?.throwIfAborted();
  if (!validName(model)) throw new InvalidLocalModel('Select an exact installed local model tag.');
  const timer = bounded(signal, 8000);
  const entry = (await installed(timer, fetchImpl)).get(model);
  const capabilities = entry && await inspect(model, timer, fetchImpl);
  if (!capabilities) throw new InvalidLocalModel('The selected tag is not an installed local GGUF model.');
  return { ...entry, ...capabilities };
}

// Check complete single raster framing and dimensions before sending bytes to the local model.
export function validateImageCaptionInput(raw, format) {
  if (!validateImageTextInput(raw, format)) return false;
  if (format === 'png') {
    if (raw.length < 45 || raw.readUInt32BE(8) !== 13 || raw.toString('latin1', 12, 16) !== 'IHDR' ||
        !validLocalImageDimensions({ width: raw.readUInt32BE(16), height: raw.readUInt32BE(20) })) return false;
    let imageData = false;
    for (let offset = 33, count = 0; offset + 12 <= raw.length && ++count <= 4096;) {
      const size = raw.readUInt32BE(offset), name = raw.toString('latin1', offset + 4, offset + 8);
      offset += 12 + size;
      if (offset > raw.length || ['IHDR', 'acTL', 'fcTL', 'fdAT'].includes(name)) return false;
      if (name === 'IDAT' && size) imageData = true;
      if (name === 'IEND') return imageData && size === 0 && offset === raw.length;
    }
    return false;
  }
  if (raw.readUInt16BE(raw.length - 2) !== 0xffd9) return false;
  let dimensions = false;
  for (let i = 2, segments = 0; i + 4 <= raw.length && ++segments <= 512;) {
    if (raw[i++] !== 255) return false;
    while (i < raw.length && raw[i] === 255) i++;
    const marker = raw[i++];
    if (i + 2 > raw.length) return false;
    const len = raw.readUInt16BE(i);
    if (len < 2 || i + len > raw.length) return false;
    if (marker === 0xda) return dimensions && len >= 6 && i + len + 2 < raw.length;
    if (JPEG_SOF.has(marker)) {
      if (dimensions || len < 8 || raw[i + 2] !== 8 || !validLocalImageDimensions({
        height: raw.readUInt16BE(i + 3), width: raw.readUInt16BE(i + 5)
      })) return false;
      dimensions = true;
    }
    i += len;
  }
  return false;
}

export function validImageCaptionResult(result) {
  return !!result && validName(result.model) && typeof result.caption === 'string' &&
    !!result.caption.trim() && Buffer.byteLength(result.caption) <= MAX_CAPTION;
}

export async function captionLocalImage(raw, { format, model, signal, fetchImpl } = {}) {
  signal?.throwIfAborted();
  if (!validateImageCaptionInput(raw, format)) throw new InvalidCaptionImage('Use a single PNG or JPEG image no larger than 8 MiB.');
  if (!(await inspectLocalModel(model, { signal, fetchImpl })).vision)
    throw new InvalidLocalModel('The selected tag is not an installed local GGUF vision model.');
  const result = await ollama('/api/chat', { limit: MAX_CAPTION * 4, signal: bounded(signal, 120000), fetchImpl, data: {
    model, stream: false, think: false, keep_alive: 0, options: { num_predict: 256, num_ctx: 3072, temperature: 0 },
    messages: [{ role: 'user', content: 'Describe what is visibly present in this image in one short paragraph. Do not guess identities or hidden details.',
      images: [raw.toString('base64')] }]
  } });
  const answer = { model, caption: typeof result?.message?.content === 'string' ? result.message.content.trim() : null };
  if (result?.model !== model || result?.done !== true || result?.message?.role !== 'assistant' || !validImageCaptionResult(answer))
    throw new LocalModelsUnavailable('The local model did not return a valid caption.');
  return answer;
}

export async function localModelCompletion(body, { signal, fetchImpl } = {}) {
  signal?.throwIfAborted();
  const allowed = ['model', 'messages', 'stream', 'tools', 'tool_choice', 'max_tokens', 'max_completion_tokens', 'temperature', 'top_p', 'stop', 'seed', 'parallel_tool_calls', 'reasoning_effort'];
  const roles = ['system', 'developer', 'user', 'assistant', 'tool', 'function'];
  if (!body || !Array.isArray(body.messages) || !body.messages.length || body.messages.length > 1024 || body.stream === true ||
      Object.keys(body).some(key => !allowed.includes(key)) ||
      body.messages.some(m => !m || !roles.includes(m.role) ||
        (typeof m.content !== 'string' && !(m.role === 'assistant' && m.content == null && Array.isArray(m.tool_calls)) &&
          !(Array.isArray(m.content) && m.content.every(p => p?.type === 'text' && typeof p.text === 'string'))) ||
        Object.keys(m).some(key => !['role', 'content', 'name', 'tool_calls', 'tool_call_id', 'function_call'].includes(key))) ||
      (body.tools !== undefined && (!Array.isArray(body.tools) || body.tools.length > 128 ||
        body.tools.some(t => t?.type !== 'function' || !t.function || typeof t.function.name !== 'string'))))
    throw new InvalidLocalModel('The local model accepts bounded non-streaming text chat and function tools only.');
  const payload = { ...body, stream: false };
  if (Buffer.byteLength(JSON.stringify(payload)) > 1024 * 1024) throw new InvalidLocalModel('The local chat exceeded the input limit.');
  const found = await inspectLocalModel(body.model, { signal, fetchImpl });
  if (body.tools?.length && !found.tools) throw new InvalidLocalModel('The selected local model does not advertise function tools.');
  const result = await ollama('/v1/chat/completions', { data: payload, signal: bounded(signal, 120000), limit: 1024 * 1024, fetchImpl });
  if (result?.model !== body.model || !Array.isArray(result.choices) || !result.choices.length)
    throw new LocalModelsUnavailable('The selected local model did not return a valid completion.');
  return result;
}

export { validName as validLocalModelName };
