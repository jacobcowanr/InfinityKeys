import { z } from 'zod';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const ZAI_MCP_SERVICES = Object.freeze([
  { id: 'web_search', label: 'Web Search', transport: 'http', url: 'https://api.z.ai/api/mcp/web_search_prime/mcp' },
  { id: 'web_reader', label: 'Web Reader', transport: 'http', url: 'https://api.z.ai/api/mcp/web_reader/mcp' },
  { id: 'vision', label: 'Vision', transport: 'stdio' }
]);

/** Use the selected active Z.ai key; auto-select only when the profile has exactly one. */
export function resolveZaiKey(keys = [], selectedId = '') {
  const eligible = keys.filter(k => k?.provider === 'zhipu' && (k.lifecycle || 'active') === 'active' && typeof k.secret === 'string' && k.secret);
  if (selectedId) return eligible.find(k => k.id === selectedId) || null;
  return eligible.length === 1 ? eligible[0] : null;
}

export function zaiToolName(serviceId, remoteName) {
  const service = String(serviceId).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const tool = String(remoteName).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return `zai_${service}_${tool}`.slice(0, 120);
}

const visionEntry = fileURLToPath(new URL('../../node_modules/@z_ai/mcp-server/build/index.js', import.meta.url));
const inheritedEnv = ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'SYSTEMROOT', 'WINDIR'];

function visionEnvironment(apiKey) {
  const env = Object.fromEntries(inheritedEnv.filter(name => typeof process.env[name] === 'string').map(name => [name, process.env[name]]));
  return { ...env, Z_AI_API_KEY: apiKey, Z_AI_MODE: 'ZAI' };
}

export function connectZaiService(service, apiKey, version = '1.0.0') {
  const client = new Client({ name: `infinitykeys-zai-${service.id}`, version }, { capabilities: {} });
  if (service.transport === 'http') {
    const transport = new StreamableHTTPClientTransport(new URL(service.url), {
      requestInit: { headers: { Authorization: `Bearer ${apiKey}` } }
    });
    return { client, transport };
  }
  const transport = new StdioClientTransport({ command: process.execPath, args: [visionEntry], env: visionEnvironment(apiKey), stderr: 'inherit' });
  return { client, transport };
}

/**
 * Wrap a startup-authenticated Z.ai MCP client so every tool invocation re-checks
 * that the same active vault key is still selected, closing stale clients immediately.
 */
export function createZaiToolHandler({ getSelectedKey, expectedId, expectedSecret, client, serviceLabel, fail }) {
  let closed = false;
  return async (remoteName, args) => {
    const current = getSelectedKey();
    if (closed || !current || current.id !== expectedId || current.secret !== expectedSecret) {
      closed = true;
      try { await client.close(); } catch { /* ignore */ }
      return fail(`The selected Z.ai key changed or is no longer active for ${serviceLabel}. Restart this MCP connection to load the current key.`);
    }
    try { return await client.callTool({ name: remoteName, arguments: args }); }
    catch { return fail(`The Z.ai ${serviceLabel} request failed. Check the selected key and service access, then restart this MCP connection.`); }
  };
}

/** Convert the JSON Schema used by remote MCP tools into local Zod schemas for the IK MCP registry. */
export function jsonSchemaToZod(schema = {}, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 14) return z.unknown();
  let value;
  if (Array.isArray(schema.enum)) {
    const options = schema.enum.map(item => z.literal(item));
    value = options.length === 1 ? options[0] : options.length ? z.union(options) : z.never();
  } else if (Object.prototype.hasOwnProperty.call(schema, 'const')) value = z.literal(schema.const);
  else if (schema.type === 'object' || schema.properties) {
    const shape = {};
    const required = new Set(Array.isArray(schema.required) ? schema.required : []);
    for (const [key, item] of Object.entries(schema.properties || {})) {
      let field = jsonSchemaToZod(item, depth + 1);
      if (!required.has(key)) field = field.optional();
      shape[key] = field;
    }
    value = z.object(shape);
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') value = value.catchall(jsonSchemaToZod(schema.additionalProperties, depth + 1));
    else if (schema.additionalProperties === true) value = value.passthrough();
  } else if (schema.type === 'array') {
    value = z.array(jsonSchemaToZod(schema.items || {}, depth + 1));
    if (Number.isInteger(schema.minItems)) value = value.min(schema.minItems);
    if (Number.isInteger(schema.maxItems)) value = value.max(schema.maxItems);
  } else if (schema.type === 'string') {
    value = z.string();
    if (Number.isInteger(schema.minLength)) value = value.min(schema.minLength);
    if (Number.isInteger(schema.maxLength)) value = value.max(schema.maxLength);
    if (schema.format === 'email') value = value.email();
    if (schema.format === 'uri' || schema.format === 'url') value = value.url();
  } else if (schema.type === 'integer') {
    value = z.number().int();
    if (Number.isFinite(schema.minimum)) value = value.min(schema.minimum);
    if (Number.isFinite(schema.maximum)) value = value.max(schema.maximum);
  } else if (schema.type === 'number') {
    value = z.number();
    if (Number.isFinite(schema.minimum)) value = value.min(schema.minimum);
    if (Number.isFinite(schema.maximum)) value = value.max(schema.maximum);
  } else if (schema.type === 'boolean') value = z.boolean();
  else if (Array.isArray(schema.anyOf || schema.oneOf)) {
    const options = (schema.anyOf || schema.oneOf).map(item => jsonSchemaToZod(item, depth + 1));
    value = options.length === 1 ? options[0] : options.length ? z.union(options) : z.unknown();
  } else value = z.unknown();

  if (schema.nullable === true) value = value.nullable();
  if (typeof schema.description === 'string' && schema.description) value = value.describe(schema.description);
  return value;
}
