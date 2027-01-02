#!/usr/bin/env node
// InfinityKeys MCP server (stdio). Add it to any MCP-capable agent:
//   claude mcp add infinitykeys -- node /path/to/InfinityKeys/src/mcp/server.js
// Works whether or not the desktop app is open (it reads the same encrypted vault).
import pkg from '../../package.json' with { type: 'json' };
import '../main/testing-env.js';   // first: the (Testing) bundle self-configures before anything reads the env
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { ZAI_MCP_SERVICES, connectZaiService, createZaiToolHandler, jsonSchemaToZod, resolveZaiKey, zaiToolName } from '../core/zai.js';
import { Vault, chainHolder, universalNames, secretAccessMode, agentWriteAccessMode, regLabel, STATES } from '../core/vault.js';
import { buildRegister } from '../core/register.js';
import { checkOne, checkAllKeys } from '../core/checker.js';
import { loadProviders, detectProvider, isBundledTrustedProvider, BAD_STATES } from '../core/providers.js';
import { readGatewayLog, requestApproval } from '../core/gateway.js';
import { gatewayDoctor } from '../core/gateway-doctor.js';
import {
  MAX_CONTEXT_WINDOW, MAX_PROMPT_BYTES, MAX_PROMPT_SEGMENTS, PROMPT_COMPRESSION, PROMPT_ROLES, previewPromptBudget
} from '../core/prompt-budget.js';
import { usageSummary, capStatus } from '../core/usage.js';
import { cacheStats, cacheClear } from '../core/cache.js';
import { GUARD_MODES, guardrailSettings, guardrailsLoosened } from '../core/guardrails.js';
import { previewRoutes, cleanRouteEntries, ALIASES, EXPLICIT_ALIAS } from '../core/routing.js';
import { previewCombos, findCombo, upsertCombo, removeCombo, STRATEGIES, STRATEGY_IDS, MAX_TARGETS, MAX_CONTEXT_TOKENS } from '../core/combos.js';
import { dueKeys } from '../core/reminders.js';
import { scanForLeaks, publicFinding, defaultRoots } from '../core/leakscan.js';
import { searchAudit, appendAudit } from '../core/audit.js';
import { healthReport } from '../core/health.js';
import { scanFiles, scanUploads, publicCandidate, normalizeSecret } from '../core/importer.js';
import { resolveProfileArg, getProfile } from '../core/profiles.js';
import { unlockFromEnv, PASSPHRASE_REQUIRED, keyStorageFingerprint, lockVaultKey } from '../core/crypto.js';
import { plain } from '../core/approval-text.js';

// The server serves one profile for its whole life: --profile <id or name>, else INFINITYKEYS_PROFILE,
// else the profile that was active in the app when the agent started it.
let profileId;
try { profileId = resolveProfileArg(process.argv, process.env); } catch (e) { process.stderr.write(`infinitykeys mcp: ${e.message}\n`); process.exit(1); }
// A passphrase-protected profile can only be read once unlocked. The MCP server stays up either way
// (so the agent host sees a clear message instead of "connection closed"); tools just report the state.
const unlockState = unlockFromEnv();
// A connected MCP process can outlive a passphrase change made in the app. Detect
// any change to the stored data-key item on every tool call, discard its cached
// key, and require the client to start a fresh MCP process.
const startupKeyFingerprint = keyStorageFingerprint();
let keyStorageChanged = false;
const keyStorageChangedMessage = 'This vault\'s key protection changed while this MCP connection was running. Vault access is sealed; restart this MCP connection before using it.';
if (unlockState === 'needs-passphrase' || unlockState === 'wrong') {
  process.stderr.write(`infinitykeys mcp: this profile's vault is passphrase-protected and ${unlockState === 'wrong' ? 'INFINITYKEYS_PASSPHRASE is wrong' : 'INFINITYKEYS_PASSPHRASE is not set'}. Tools will report "vault sealed" until it is unlocked.\n`);
}
const sealedMessage = 'This profile\'s vault is passphrase-protected and sealed for this MCP server. Set INFINITYKEYS_PASSPHRASE in the server\'s environment (note: that puts the passphrase where this agent can read it), or use the InfinityKeys app.';
const vault = new Vault().init();
const MCP_VERSION = pkg.version;
const server = new McpServer({ name: 'infinitykeys', version: MCP_VERSION });
// Every tool: a sealed vault becomes a clear message, not a stack trace.
const _register = server.registerTool.bind(server);
server.registerTool = (name, config, cb) => _register(name, config, async (...args) => {
  try {
    if (keyStorageChanged || keyStorageFingerprint() !== startupKeyFingerprint) {
      keyStorageChanged = true;
      lockVaultKey();
      return { content: [{ type: 'text', text: keyStorageChangedMessage }], isError: true };
    }
    return await cb(...args);
  }
  catch (e) {
    if (e?.message === PASSPHRASE_REQUIRED) return { content: [{ type: 'text', text: sealedMessage }], isError: true };
    throw e;
  }
});

// Vault writes from an agent (new keys, imports, chain or routing changes, new scoped keys) need the same
// Writes always ask unless the separate agent-write setting is "on". Raw-secret access never authorizes a mutation.
const MAX_APPROVAL_LINES = 150;
async function approveWrite(action, info, { alwaysAsk = false, agent = 'mcp' } = {}) {
  if (Array.isArray(info.lines) && info.lines.length > MAX_APPROVAL_LINES) {
    return { approved: false, reason: `Too many items to display cleanly (${info.lines.length} lines, max ${MAX_APPROVAL_LINES}). Split the request into smaller batches.` };
  }
  const s = vault.getSettings();
  if (!alwaysAsk) {
    const grant = vault.matchWriteGrant({ agent, action });
    if (grant) {
      vault.touchWriteGrant(grant.id);
      appendAudit({ event: 'agent_write', agent, agentLabel: 'MCP agent', ok: true, action, reason: 'scoped write grant', grantId: grant.id, keyName: info.keyName || '' });
      return { approved: true, reason: 'scoped write grant', grantId: grant.id };
    }
    if (agentWriteAccessMode(s) === 'on') {
      appendAudit({ event: 'agent_write', agent, agentLabel: 'MCP agent', ok: true, action, reason: 'global broad write access on', keyName: info.keyName || '' });
      return { approved: true, reason: 'global broad write access on' };
    }
  }
  const d = await requestApproval({ port: s.gatewayPort, info: { action, requester: 'MCP agent', ...info } });
  appendAudit({ event: 'agent_write', agent, agentLabel: 'MCP agent', ok: d.approved, action, reason: d.reason, keyName: info.keyName || '' });
  return d;
}
const notApproved = (d) => fail(`Not approved: ${d.reason}. Ask the person at the Mac to approve it in InfinityKeys, or make the change in the app.`);
// An approval covers the setting as it was when the request was made. `pick` reads the part being changed; if the
// person changed that part while the request was open, nothing is saved. Checked and saved under one vault lock.
const snapshot = (v) => JSON.stringify(v) ?? '';
const pendingChange = (what) => new Error(`${what} changed while this request was pending. Review the current settings and try again.`);
function saveIfUnchanged(what, pick, before, apply) {
  vault.mutate(d => {
    if (snapshot(pick(d.settings)) !== before) throw pendingChange(what);
    apply(d.settings, d);
  });
}

const ok = (data) => ({ content: [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const fail = (msg) => ({ content: [{ type: 'text', text: msg }], isError: true });
const find = (ref) => vault.getKey(ref);
const MAX_REF = 300, MAX_PROVIDER = 100, MAX_MODEL = 120, MAX_PATH = 4096, MAX_IMPORT_TEXT = 1024 * 1024;
const MAX_TAGS = 20, MAX_TAG = 100, MAX_LIST = 100;
/** Provider health metadata is allow-listed: provider messages are untrusted and may echo key material. */
const publicStatus = (s) => ({
  state: typeof s?.state === 'string' && STATES.includes(s.state) ? s.state : 'unchecked',
  checkedAt: typeof s?.checkedAt === 'string' ? s.checkedAt : null,
  httpStatus: Number.isInteger(s?.httpStatus) ? s.httpStatus : null,
  latencyMs: Number.isFinite(s?.latencyMs) ? s.latencyMs : null
});
const publicCheck = (r) => ({ id: r.id, name: r.name, provider: r.provider, ...publicStatus(r) });
const publicHealthReport = () => {
  const report = healthReport(vault);
  return { ...report, brokenKeys: (report.brokenKeys || []).map(({ id, name, provider, state, chainPosition, keyPageUrl }) => ({ id, name, provider, state, chainPosition, ...(keyPageUrl ? { keyPageUrl } : {}) })) };
};
const realFolder = (p) => { const abs = path.resolve(String(p).replace(/^~(?=$|[\\/])/, os.homedir())); try { return fs.realpathSync(abs); } catch { return abs; } };
const pub = (k) => { const d = vault.read(); return Vault.publicKey(k, d.chain); };
const allowedLeakRoots = () => defaultRoots(vault.getSettings().leakScan || {}).filter(r => !r.dotfilesOnly).map(r => realFolder(r.path));
const isInsideRoots = (target, roots) => roots.some(a => target === a || target.startsWith(a + path.sep));
function splitLine(prefix, text, max = 320) {
  const s = String(text ?? '').trim();
  const firstRoom = Math.max(20, max - prefix.length);
  if (s.length <= firstRoom) return [`${prefix}${s}`];
  const contPrefix = `${prefix.replace(/:\s*$/, '')} (cont.): `;
  const contRoom = Math.max(20, max - contPrefix.length);
  const out = [`${prefix}${s.slice(0, firstRoom)}`];
  for (let i = firstRoom; i < s.length; i += contRoom) out.push(`${contPrefix}${s.slice(i, i + contRoom)}`);
  return out;
}
function wrapLines(label, items, fallback = 'none', max = 320) {
  const clean = (items || []).map(x => String(x ?? '').trim()).filter(Boolean);
  if (!clean.length) return [`${label}: ${fallback}`];
  const out = [];
  let cur = `${label}: `;
  for (const item of clean) {
    const sep = cur.endsWith(': ') ? '' : ', ';
    if (cur.length + sep.length + item.length <= max) cur += sep + item;
    else {
      if (!cur.endsWith(': ')) out.push(cur);
      const nextPrefix = `${label} (cont.): `;
      if (nextPrefix.length + item.length <= max) cur = `${nextPrefix}${item}`;
      else { out.push(...splitLine(nextPrefix, item, max)); cur = `${label} (cont.): `; }
    }
  }
  if (!cur.endsWith(': ')) out.push(cur);
  return out;
}

server.registerTool('list_keys', {
  description: 'List stored API keys (secrets masked) with provider, health status, fallback-chain position and register fields (register id K-###, lifecycle active/superseded/revoked, purpose, environment). Bad active keys include replaceAt: a direct link to the provider\'s API-key page.',
  inputSchema: { provider: z.string().max(MAX_PROVIDER).optional().describe('Filter by provider id'), state: z.enum(STATES).optional().describe('Filter by health, e.g. valid, invalid'),
    lifecycle: z.enum(['active', 'superseded', 'revoked']).optional().describe('Filter by lifecycle') }
}, async ({ provider, state, lifecycle }) => ok(vault.listKeys()
  .filter(k => (!provider || k.provider === provider) && (!state || k.status?.state === state) && (!lifecycle || (k.lifecycle || 'active') === lifecycle))
  .map(({ id, name, provider, masked, tags, status, inChain, chainPosition, keyPage, regNo, lifecycle: lc, purpose, environment }) => ({ id, register: regLabel(regNo) || null,
    name, provider, masked, tags, lifecycle: lc || 'active', purpose: purpose || '', environment: environment || '', status: publicStatus(status), inChain, chainPosition,
    ...((lc || 'active') === 'active' && BAD_STATES.includes(status?.state) ? { replaceAt: keyPage } : {}) }))));

server.registerTool('key_register', {
  description: 'The key register as Markdown: one row per key with register id, purpose, environment, how agents reach it, where it is stored, created / expires / rotate-by dates, dashboard link, lifecycle status, replaced-by and last health. Metadata only: never contains a secret or a masked secret.',
  inputSchema: {}
}, async () => ok(buildRegister(vault.read(), { profileName: getProfile(profileId)?.name || profileId, appVersion: MCP_VERSION })));

server.registerTool('get_universal_endpoint', {
  description: 'Get the local InfinityKeys gateway endpoints. Point any chat-API (/v1) or Anthropic (/anthropic) client here instead of using raw provider keys; the gateway falls back to the next working key automatically. The universal key itself is never returned here: put it in the client\'s own config (copy it in the InfinityKeys app), or call create_scoped_key for a limited key.',
  inputSchema: {}
}, async () => {
  const s = vault.getSettings();
  const base = `http://127.0.0.1:${s.gatewayPort}`;
  return ok({ openaiBaseUrl: `${base}/v1`, anthropicBaseUrl: `${base}/anthropic`, deepseekBaseUrl: `${base}/deepseek`, model: 'auto',
    apiKey: 'Not returned to agents. Use the universal key from the InfinityKeys app (Universal Key → Copy) in this client\'s config or environment (e.g. OPENAI_API_KEY), outside the chat transcript, or ask for a scoped key with create_scoped_key (needs approval).',
    profile: { id: profileId, name: getProfile(profileId)?.name || profileId },
    note: 'The gateway runs while the InfinityKeys app (or `infinitykeys gateway`) is running, and serves the profile that is active in the app. Keys from this MCP profile only work there while it is the active profile.' });
});

server.registerTool('get_secret', {
  description: 'Return the raw secret for one key. Controlled by the "Raw secret access" mode in InfinityKeys: off (always refused), ask (default: the person at the Mac must click Allow in the InfinityKeys app; times out as denied), on (allowed). Prefer get_universal_endpoint or a scoped key.',
  inputSchema: { key: z.string().min(1).max(MAX_REF).describe('Key id or name'), reason: z.string().max(500).optional().describe('Why the raw secret is needed (shown in the approval dialog)') }
}, async ({ key, reason }) => {
  const s = vault.getSettings();
  const mode = secretAccessMode(s);
  const k = find(key);
  if (!k) return fail(`No key named or with id "${key}"`);
  const audit = (ok, why) => appendAudit({ event: 'secret_access', agent: 'mcp', agentLabel: 'MCP agent', keyId: k.id, keyName: k.name, provider: k.provider, ok, mode, reason: why });
  if (mode === 'off') { audit(false, 'mode off'); return fail('Raw secret access is off in InfinityKeys (Agent Workspace → Tools & Permissions). Use get_universal_endpoint or a unique key instead.'); }
  if (mode === 'ask') {
    const d = await requestApproval({ port: s.gatewayPort,
      info: { keyId: k.id, keyName: k.name, provider: k.provider, requester: reason ? `MCP agent: ${reason}` : 'MCP agent' } });
    if (!d.approved) { audit(false, d.reason); return fail(`Not approved: ${d.reason}. Use get_universal_endpoint or a unique key instead.`); }
  }
  audit(true, mode === 'ask' ? 'approved' : 'mode on');
  return ok({ name: k.name, provider: k.provider, secret: k.secret });
});

server.registerTool('list_cloud_credentials', {
  description: 'List stored cloud / storage credentials (Cloudflare R2, AWS S3, Backblaze B2, DigitalOcean Spaces, Wasabi, S3-compatible, Cloudflare API tokens). Secret access keys and API tokens are masked; endpoint, bucket, region and account ID are shown.',
  inputSchema: { provider: z.string().max(MAX_PROVIDER).optional().describe('Filter by provider id, e.g. cloudflare-r2, aws-s3') }
}, async ({ provider }) => ok(vault.listCredentials().filter(c => !provider || c.provider === provider)));

server.registerTool('get_cloud_credential', {
  description: 'Return one cloud / storage credential with its secret fields. Same rules as get_secret: controlled by the "Raw secret access" mode (off, ask = approved in the InfinityKeys app, on).',
  inputSchema: { credential: z.string().min(1).max(MAX_REF).describe('Credential id or name'), reason: z.string().max(500).optional() }
}, async ({ credential, reason }) => {
  const s = vault.getSettings();
  const mode = secretAccessMode(s);
  const c = vault.getCredential(credential);
  if (!c) return fail(`No cloud credential named or with id "${credential}"`);
  const audit = (ok, why) => appendAudit({ event: 'secret_access', agent: 'mcp', agentLabel: 'MCP agent', keyId: c.id, keyName: c.name, provider: c.provider, ok, mode, reason: why });
  if (mode === 'off') { audit(false, 'mode off'); return fail('Raw secret access is off in InfinityKeys (Agent Workspace → Tools & Permissions).'); }
  if (mode === 'ask') {
    const d = await requestApproval({ port: s.gatewayPort,
      info: { keyId: c.id, keyName: c.name, provider: c.provider, requester: reason ? `MCP agent: ${reason}` : 'MCP agent' } });
    if (!d.approved) { audit(false, d.reason); return fail(`Not approved: ${d.reason}.`); }
  }
  audit(true, mode === 'ask' ? 'approved' : 'mode on');
  return ok({ name: c.name, provider: c.provider, fields: c.fields });
});

server.registerTool('add_key', {
  description: 'Store a new API key in the vault. Provider is auto-detected from the key prefix when omitted. The key is health-checked right away. Needs approval in the InfinityKeys app (unless Raw secret access is "on").',
  inputSchema: {
    secret: z.string().min(8).max(8192), name: z.string().max(MAX_REF).optional(), provider: z.string().max(MAX_PROVIDER).optional(),
    tags: z.array(z.string().max(MAX_TAG)).max(MAX_TAGS).optional(), addToChain: z.boolean().optional().describe('Append to the universal-key fallback chain'),
    model: z.string().regex(/^[\x21-\x7e]*$/).max(MAX_MODEL).optional().describe('Model to use for this key in the fallback chain')
  }
}, async ({ secret, name, provider, tags, addToChain, model }) => {
  try {
    const n = normalizeSecret(secret);
    if (n.placeholder) return fail('That looks like a placeholder, not a real key.');
    const inferred = !provider;
    const p = provider || detectProvider(n.value) || 'custom';
    const confirmed = !inferred && isBundledTrustedProvider(p);
    const requestedName = String(name || p).trim() || p;
    const addLines = [`Key name: ${requestedName}`, `Provider: ${p}`,
      `Destination: ${confirmed ? `bundled trusted provider (${p})` : `UNCONFIRMED (${inferred ? 'inferred ' : ''}${p}) — will not send key until confirmed`}`,
      `Fallback chain: ${addToChain ? `append the key${model ? ` with model ${model}` : ' with the provider default model'}` : 'do not add'}`];
    const d = await approveWrite('add_key', { keyName: requestedName, provider: p, summary: `Add a ${p} key${addToChain ? ' and put it in the fallback chain' : ''}`, lines: addLines });
    if (!d.approved) return notApproved(d);
    const k = vault.addKey({ secret: n.value, name, provider: p, tags: tags || [], destinationConfirmed: confirmed, destinationSource: inferred ? 'inferred' : confirmed ? 'bundled' : 'user' });
    // Same rule as set_fallback_chain: only a key whose provider has a chat /v1 endpoint can be in the chain.
    const chainReady = Vault.chainable(vault.read().keys.find(x => x.id === k.id));
    if (addToChain && chainReady) vault.mutate(d => { if (!d.chain.some(c => c.keyId === k.id)) d.chain.push({ keyId: k.id, model: model || '' }); });
    const status = publicCheck(await checkOne(vault, k.id));
    return ok({ added: { id: k.id, name: k.name, provider: p, masked: k.masked }, corrections: n.fixes, warnings: n.warnings, status, needsDestinationConfirm: !confirmed,
      ...(addToChain ? { inChain: chainReady, ...(chainReady ? {} : { chainNote: `Saved, but not added to the fallback chain: "${k.name}" is not chain-ready (its provider has no chat /v1 endpoint).` }) } : {}) });
  } catch (e) { return fail(e.message); }
});

server.registerTool('import_keys_from_text', {
  description: 'Find API keys in file contents (.env, JSON, YAML, CSV, notes), identify each provider and repair formatting (quotes, Bearer prefixes, VAR= prefixes, line breaks, invisible characters, wrong prefix case). dryRun (default true) only previews; set dryRun=false to import every non-placeholder, non-duplicate key (needs approval in the InfinityKeys app).',
  inputSchema: { text: z.string().max(MAX_IMPORT_TEXT), filename: z.string().max(255).optional(), dryRun: z.boolean().optional(), addToChain: z.boolean().optional() }
}, async ({ text, filename, dryRun = true, addToChain = false }) =>
  importCandidates(scanFiles([{ name: filename || 'agent input', text }], vault), dryRun, addToChain));

// Reading arbitrary local files is off by default: an injected prompt could point it at any file.
// Set INFINITYKEYS_MCP_FILE_IMPORT=1 in the MCP server's environment to turn it on (imports still need approval).
if (process.env.INFINITYKEYS_MCP_FILE_IMPORT === '1') server.registerTool('import_keys_from_file', {
  description: 'Find API keys in a local file of any common format: PDF (scanned PDFs via OCR), Word .docx, Excel .xlsx, PowerPoint .pptx, OpenDocument, RTF, CSV, zip archives, screenshots/photos (PNG, JPEG, HEIC… read on-device with Apple Vision), .env, JSON, YAML or plain text. Identifies each provider, repairs formatting, never imports spreadsheet password columns. dryRun (default true) only previews.',
  inputSchema: { path: z.string().min(1).max(MAX_PATH).describe('Absolute path to the file'), dryRun: z.boolean().optional(), addToChain: z.boolean().optional() }
}, async ({ path: filePath, dryRun = true, addToChain = false }) => {
  const fs = await import('node:fs');
  const nodePath = await import('node:path');
  let st;
  try { st = fs.statSync(filePath); } catch { return fail(`No file at ${filePath}`); }
  if (!st.isFile()) return fail('That path is not a file');
  if (st.size > 25 * 1024 * 1024) return fail('File is larger than 25 MB');
  return importCandidates(await scanUploads([{ name: nodePath.basename(filePath), bytes: fs.readFileSync(filePath) }], vault), dryRun, addToChain);
});

async function importCandidates(all, dryRun, addToChain) {
  const unreadable = all.filter(c => c.skipped).map(({ file, reason }) => ({ file, reason }));
  const cands = all.filter(c => !c.skipped);
  if (dryRun) return ok({ dryRun: true, found: cands.map(publicCandidate), ...(unreadable.length ? { unreadable } : {}) });
  const want = cands.filter(c => c.selected && c.kind !== 'oauth');
  if (want.length) {
    const importLines = [
      `Credentials to import: ${want.length}`,
      ...want.flatMap((c, i) => splitLine(`${i + 1}. `, `${c.name} (${c.provider || 'custom'}${c.kind === 'cloud' ? ' · cloud credential' : ' · API key'})`)),
      `Fallback chain: ${addToChain ? 'append chain-ready keys' : 'do not add'}`
    ];
    const d = await approveWrite('import_keys', { keyName: want.map(c => c.name).slice(0, 5).join(', '), summary: `Import ${want.length} key(s)${addToChain ? ' into the vault and the fallback chain' : ' into the vault'}`, lines: importLines });
    if (!d.approved) return notApproved(d);
  }
  const added = []; const skipped = [...unreadable.map(u => ({ name: u.file, reason: u.reason }))];
  for (const c of cands) {
    if (c.kind === 'oauth') { skipped.push({ name: c.name, reason: 'OAuth token: add it in the InfinityKeys app (Vault → OAuth tokens). Agents cannot import these.' }); continue; }
    if (!c.selected) { skipped.push({ name: c.name, reason: c.placeholder ? 'placeholder' : `duplicate of ${c.duplicateOf}` }); continue; }
    // Grouped cloud / storage variables are one credential (as in the app), never an API key made of the joined values.
    if (c.kind === 'cloud') {
      try {
        const cred = vault.addCredential({ provider: c.provider, name: c.name, fields: c.cloud, notes: `Imported by an MCP agent from ${c.source.file}` });
        added.push({ kind: 'cloud', id: cred.id, name: cred.name, provider: cred.provider });
      } catch (e) { skipped.push({ name: c.name, reason: e.message }); }
      continue;
    }
    try {
      const k = vault.addKey({ name: c.name, provider: c.provider, secret: c.value, tags: ['imported'],
        ...(c.providerInferred !== false ? { destinationConfirmed: false, destinationSource: 'inferred' } : {}) });
      if (addToChain && c.chainable) vault.mutate(d => { if (!d.chain.some(x => x.keyId === k.id)) d.chain.push({ keyId: k.id, model: '' }); });
      added.push({ ...publicCheck(await checkOne(vault, k.id)), corrections: c.fixes, warnings: c.warnings });
    } catch (e) { skipped.push({ name: c.name, reason: e.message }); }
  }
  return ok({ added, skipped });
}

server.registerTool('check_key', {
  description: 'Run a live health check against the provider for one key.',
  inputSchema: { key: z.string().min(1).max(MAX_REF).describe('Key id or name') }
}, async ({ key }) => {
  const k = find(key);
  return k ? ok(publicCheck(await checkOne(vault, k.id))) : fail(`No key named or with id "${key}"`);
});

server.registerTool('check_all_keys', {
  description: 'Run live health checks for every stored key and return the results.',
  inputSchema: {}
}, async () => ok((await checkAllKeys(vault)).map((r) => { const s = publicStatus(r); return { name: r.name, provider: r.provider, state: s.state, httpStatus: s.httpStatus, latencyMs: s.latencyMs }; })));

server.registerTool('get_fallback_chain', {
  description: 'Show the ordered fallback chain behind a universal key. There are three universal keys, each with its own chain; universal picks one (default 1).',
  inputSchema: { universal: z.number().int().min(1).max(3).optional().describe('Universal key 1, 2 or 3 (default 1)') }
}, async ({ universal = 1 }) => { try { return ok(vault.getChain(undefined, universal)); } catch (e) { return fail(e.message); } });

server.registerTool('set_fallback_chain', {
  description: 'Replace the fallback chain order. Each entry must be the id (or exact name) of a key already saved in the vault whose provider has a chat /v1 endpoint (chain-ready); see list_keys. No new keys or base URLs can be entered here. The gateway still fails over automatically, in this order, when a key is out of credits, rate-limited, rejected or down.',
  inputSchema: { entries: z.array(z.object({ key: z.string().min(1).max(MAX_REF), model: z.string().regex(/^[\x21-\x7e]*$/).max(MAX_MODEL).optional() })).min(1).max(12),
    universal: z.number().int().min(1).max(3).optional().describe('Which universal key\'s chain to replace: 1, 2 or 3 (default 1)') }
}, async ({ entries, universal = 1 }) => {
  const d = vault.read();
  const resolved = []; const seen = new Set();
  for (const e of entries) {
    const want = String(e.key || '');
    const k = d.keys.find(x => x.id === want) || (d.keys.filter(x => x.name === want).length === 1 ? d.keys.find(x => x.name === want) : null);
    if (!k) return fail(`Unknown key "${want}". Use the id of a saved key from list_keys.`);
    if (!Vault.chainable(k)) return fail(`"${k.name}" is not a chain-ready key (its provider has no chat /v1 endpoint), so it can't be in the chain.`);
    if (seen.has(k.id)) continue;
    seen.add(k.id); resolved.push({ keyId: k.id, model: e.model || '' });
  }
  const chainNow = (chain) => snapshot(chain.map(c => [c.keyId, c.model || '']));
  let before; try { before = chainNow(chainHolder(d, universal).chain); } catch (e) { return fail(e.message); }
  const targetLabels = resolved.map(x => `${d.keys.find(k => k.id === x.keyId)?.name || x.keyId}${x.model ? ` / ${x.model}` : ''}`);
  const lines = [`Universal key: ${universal}`, ...targetLabels.flatMap((t, i) => splitLine(`${i + 1}. `, t))];
  const ap = await approveWrite('set_chain', { keyName: targetLabels.join(' → ').slice(0, 100), summary: `Replace universal key ${universal} chain (${targetLabels.length} targets)`.slice(0, 300), lines });
  if (!ap.approved) return notApproved(ap);
  try { vault.setChain(resolved, universal, (chain) => { if (chainNow(chain) !== before) throw pendingChange('The chain'); }); } catch (e) { return fail(e.message); }
  return ok(vault.getChain(undefined, universal));
});

server.registerTool('list_free_providers', {
  description: 'List providers that offer free API keys, with signup links to get a key.',
  inputSchema: { category: z.string().max(60).optional().describe('llm, search, media, ...'), query: z.string().max(100).optional() }
}, async ({ category, query }) => {
  const q = (query || '').toLowerCase();
  const { version, providers } = loadProviders();
  return ok({ version, note: 'Free tiers change; confirm on the provider site.', providers: providers
    .filter(p => p.free && (!category || p.category === category) && (!q || `${p.name} ${p.freeTier}`.toLowerCase().includes(q)))
    .map(({ id, name, category, freeTier, signupUrl, openaiBaseUrl, source }) => ({ id, name, category, freeTier, signupUrl, chainReady: !!openaiBaseUrl, ...(source === 'freellmapi' ? { unverified: 'community-listed third party, not reviewed; prompts and the key pass through this company' } : {}) })) });
});

server.registerTool('health_report', {
  description: 'Summarize vault health: status counts, fallback-chain risks, stale checks and gateway failovers in the last 24h.',
  inputSchema: {}
}, async () => ok(publicHealthReport()));

server.registerTool('gateway_activity', {
  description: 'Recent universal-key gateway events (served, failovers, failures). Contains no secrets.',
  inputSchema: { limit: z.number().int().min(1).max(200).optional() }
}, async ({ limit }) => ok(readGatewayLog(limit || 30)));

server.registerTool('gateway_doctor', {
  description: 'Check whether the local gateway responds and summarize the fallback chain, spend-cap behavior, and guardrail modes. Sends no provider requests and returns no key labels, model IDs, or raw logs.',
  inputSchema: {}
}, async () => ok(await gatewayDoctor(vault)));

// ---------------------------------------------------------------- spend, scoped keys, leaks, rotation, routing, cache, audit
const scopedLabel = () => new Map(vault.read().scopedKeys.map(x => [x.id, x.label]));
const round = (b) => ({ ...b, cost: Number((b.cost || 0).toFixed(4)) });
const roundMap = (m, names) => Object.fromEntries(Object.entries(m).map(([id, b]) => [names?.get(id) || id, round(b)]));

server.registerTool('preview_prompt_budget', {
  description: 'Estimate tokens for explicitly supplied plain-text segments locally. Returns counts only. No provider call, logging by InfinityKeys, or changes to live traffic. MCP hosts may retain tool arguments, so do not pass secrets. Optional adjacent-context-duplicates mode previews savings for exact consecutive copies of text marked context.',
  annotations: { readOnlyHint: true, openWorldHint: false },
  inputSchema: {
    segments: z.array(z.object({ role: z.enum(PROMPT_ROLES), text: z.string().max(MAX_PROMPT_BYTES) })).min(1).max(MAX_PROMPT_SEGMENTS),
    contextWindow: z.number().int().min(1).max(MAX_CONTEXT_WINDOW).optional(),
    reservedOutput: z.number().int().min(0).max(MAX_CONTEXT_WINDOW).optional(),
    compression: z.enum(PROMPT_COMPRESSION).optional()
  }
}, async (args) => {
  try { return ok(previewPromptBudget(args)); }
  catch (e) { return fail(e.message); }
});

server.registerTool('usage_summary', {
  description: 'Token usage and estimated spend from gateway traffic, broken down by key, provider, model and agent (unique key), plus spend-cap status, money saved (response cache, free tiers), what switching provider mid-conversation cost (prompt cache read again) and response times per provider (median and p95, first byte and whole answer). Costs are estimates from approximate list prices; free-tier providers count as $0.',
  inputSchema: { period: z.string().regex(/^(?:today|month|all|\d{4}-\d{2}(?:-\d{2})?)$/).max(20).optional().describe('today (default), month, all, YYYY-MM-DD or YYYY-MM') }
}, async ({ period = 'today' }) => {
  const d = vault.read();
  const u = usageSummary(period);
  const keyNames = new Map(d.keys.map(k => [k.id, k.name]));
  const agents = new Map([...Object.entries(universalNames(d)), ...scopedLabel()]);
  return ok({ period, total: round(u.total), byProvider: roundMap(u.byProvider), byModel: roundMap(u.byModel),
    byKey: roundMap(u.byKey, keyNames), byAgent: roundMap(u.byAgent, agents), caps: capStatus(d.settings.caps),
    saved: Object.fromEntries(Object.entries(u.saved).map(([k, v]) => [k, Number(v.toFixed(4))])), switches: { ...u.switches, cost: Number(u.switches.cost.toFixed(4)) }, speed: u.speed,
    note: 'Estimated from approximate list prices. Unpriced models are counted in "unpriced" and add $0. Free-tier savings use the same model\'s list price and are left out when none is known. speed times are in ms.' });
});

server.registerTool('list_scoped_keys', {
  description: 'List per-agent unique ik- keys (no secrets): label, allowed providers/models, budget and spend, expiry, revoked/expired state.',
  inputSchema: {}
}, async () => {
  const now = Date.now();
  return ok(vault.listScopedKeys().map(s => {
    const per = s.budgetPeriod === 'total' ? 'all' : s.budgetPeriod === 'daily' ? 'today' : 'month';
    const spentUsd = usageSummary(per).byAgent[s.id]?.cost || 0;
    return { ...s, spentUsd: Number(spentUsd.toFixed(4)),
      state: s.revokedAt ? 'revoked' : s.expiresAt && Date.parse(s.expiresAt) <= now ? 'expired' : 'active' };
  }));
});

server.registerTool('create_scoped_key', {
  description: 'Mint a unique ik- key for one agent, limited to some providers/models, with an optional estimated spend budget (checked before each request from the price list; not a provider-side cap) and expiry. The key is returned ONCE; only its hash is stored. Use it with the gateway exactly like the universal key.',
  inputSchema: {
    label: z.string().min(1).max(80), providers: z.array(z.string().max(MAX_PROVIDER)).max(MAX_LIST).optional().describe('Allowed provider ids (empty = all)'),
    models: z.array(z.string().max(200)).max(MAX_LIST).optional().describe('Allowed models; a trailing * is a prefix wildcard (empty = all)'),
    budgetUsd: z.number().min(0).max(1_000_000_000).optional(), budgetPeriod: z.enum(['daily', 'monthly', 'total']).optional(),
    allowLocalWorkflows: z.boolean().optional().describe('Opt in to local workflows only; requires explicit Ollama-only provider and model scopes. Never enables hosted workflows.'),
    expiresInDays: z.number().positive().max(36500).optional(), expiresAt: z.string().max(40).optional().describe('ISO date; overrides expiresInDays'),
    tier: z.enum(['free', 'cheap', 'paid']).optional().describe('Lock the key to a price tier: free ($0 models only), cheap (free and cheap models) or paid (any model). "auto" then uses ik:free, ik:cheap or ik:best.')
  }
}, async ({ label, providers, models, budgetUsd, budgetPeriod, expiresInDays, expiresAt, allowLocalWorkflows = false, tier }) => {
  try {
    const period = budgetPeriod || 'monthly';
    const exp = expiresAt || (expiresInDays ? new Date(Date.now() + expiresInDays * 86400000).toISOString() : null);
    const lines = [
      ...wrapLines('Providers', providers, 'all providers'),
      ...wrapLines('Models', models, 'all models'),
      `Tier: ${tier || 'any'}`,
      `Budget: ${budgetUsd ? `$${budgetUsd} (${period})` : 'none'}`,
      `Expires: ${exp || 'never'}`,
      `Local Ollama workflows: ${allowLocalWorkflows ? 'allowed' : 'off'}`
    ];
    const ap = await approveWrite('create_scoped_key', { keyName: label, summary: `Create unique key "${label}"${providers?.length ? ` for ${providers.join(', ')}` : ' for all providers'}${tier ? `, ${tier} tier` : ''}${budgetUsd ? `, budget $${budgetUsd} (${period})` : ', no budget'}`.slice(0, 300), lines });
    if (!ap.approved) return notApproved(ap);
    const r = vault.createScopedKey({ label, providers: providers || [], models: models || [], budgetUsd: budgetUsd || 0, budgetPeriod: period, expiresAt: exp, allowLocalWorkflows, tier: tier || null });
    appendAudit({ event: 'scoped_key_created', agent: 'mcp', agentLabel: 'MCP agent', scopedKeyId: r.scoped.id, label: r.scoped.label, ok: true });
    const s = vault.getSettings();
    return ok({ scopedKey: r.key, details: r.scoped, openaiBaseUrl: `http://127.0.0.1:${s.gatewayPort}/v1`, anthropicBaseUrl: `http://127.0.0.1:${s.gatewayPort}/anthropic`,
      note: 'Store this key now; InfinityKeys cannot show it again.' });
  } catch (e) { return fail(e.message); }
});

server.registerTool('revoke_scoped_key', {
  description: 'Revoke a unique key by id or label. It stops working immediately; the universal key is unaffected. Needs approval in the InfinityKeys app (unless Raw secret access is "on").',
  inputSchema: { key: z.string().min(1).max(MAX_REF) }
}, async ({ key }) => {
  try {
    const ap = await approveWrite('revoke_scoped_key', { keyName: String(key).slice(0, 100), summary: `Revoke unique key "${key}"`.slice(0, 300) });
    if (!ap.approved) return notApproved(ap);
    const r = vault.revokeScopedKey(key);
    appendAudit({ event: 'scoped_key_revoked', agent: 'mcp', agentLabel: 'MCP agent', scopedKeyId: r.id, label: r.label, ok: true });
    return ok(r);
  } catch (e) { return fail(e.message); }
});

server.registerTool('scan_for_leaks', {
  description: 'Read-only scan of folders (default: ~/Projects plus folders added in the Leak Scan tab of the app) and optionally git history for API keys: known key formats and values matching keys stored in the vault (compared by hash). Returns masked findings with file and line. Never edits or deletes files.',
  inputSchema: { paths: z.array(z.string().min(1).max(MAX_PATH)).max(500).optional(), includeGitHistory: z.boolean().optional(), maxCommits: z.number().int().min(1).max(5000).optional() }
}, async ({ paths, includeGitHistory = false, maxCommits = 300 }) => {
  const configured = defaultRoots(vault.getSettings().leakScan || {});
  // Folders outside the ones set up in the app (symlinks resolved) need approval.
  const roots = paths?.length ? paths.map(realFolder) : configured;
  if (paths?.length) {
    const allowed = allowedLeakRoots();
    const outside = roots.filter(p => !isInsideRoots(p, allowed));
    if (outside.length) {
      const lines = [
        ...outside.flatMap(p => splitLine('Folder: ', p)),
        `Git history: ${includeGitHistory ? `included (up to ${maxCommits} commits per repository)` : 'not included'}`
      ];
      const ap = await approveWrite('scan_folders', { summary: `Scan ${outside.length} outside folder(s)`.slice(0, 300), lines });
      if (!ap.approved) return notApproved(ap);
    }
  }
  const r = await scanForLeaks({ roots, includeGitHistory, maxCommits, vault });
  return ok({ stats: r.stats, findings: r.findings.slice(0, 500).map(publicFinding),
    note: 'Values are masked. To store a found key, call import_leaked_key with its file and line. Files are never modified.' });
});

server.registerTool('import_leaked_key', {
  description: 'Import a key found by scan_for_leaks into the vault, by file path and line. Re-reads that file; does not modify it.',
  inputSchema: { file: z.string().min(1).max(MAX_PATH), line: z.union([z.number().int().min(1).max(10_000_000), z.string().regex(/^\d{1,10}$/)]), name: z.string().max(MAX_REF).optional(), addToChain: z.boolean().optional() }
}, async ({ file, line, name, addToChain }) => {
  // One file only: a folder would be walked (before any approval) and the first new key on that line of ANY file under it imported.
  const realFile = realFolder(file);
  let st; try { st = fs.statSync(realFile); } catch { return fail(`No file at ${file}`); }
  if (!st.isFile()) return fail('That path is not a file. Pass the file path shown by scan_for_leaks.');
  if (!isInsideRoots(realFile, allowedLeakRoots())) {
    const apScan = await approveWrite('scan_folders', { summary: `Scan file outside configured folders: ${path.basename(realFile)}`.slice(0, 300), lines: splitLine('File: ', realFile) });
    if (!apScan.approved) return notApproved(apScan);
  }
  const r = await scanForLeaks({ roots: [realFile], vault });
  const f = r.findings.find(x => String(x.line) === String(line) && !x.vaultKey);
  if (!f) return fail('No new (not already stored) key found at that file and line.');
  const provider = f.provider || 'custom';
  const chainReady = !!loadProviders().providers.find(p => p.id === provider)?.openaiBaseUrl;
  const ap = await approveWrite('import_keys', {
    keyName: name || f.provider || 'key', provider: f.provider || '',
    summary: `Import a key found in ${path.basename(realFile)} (line ${line})${addToChain ? ' and add to fallback chain' : ''}`.slice(0, 300),
    lines: [...splitLine('File: ', `${realFile} (line ${line})`), `Fallback chain: ${addToChain ? (chainReady ? 'append to universal key 1 chain' : 'requested, but provider is not chain-ready') : 'do not add'}`]
  });
  if (!ap.approved) return notApproved(ap);
  try {
    const k = vault.addKey({ name: name || `${provider} · ${path.basename(realFile)}`, provider, secret: f.value, tags: ['imported', 'leak-scan'], notes: `Found by leak scan in ${file} (line ${line})`,
      destinationConfirmed: false, destinationSource: 'inferred' });
    if (addToChain && chainReady) vault.mutate(d => { if (!d.chain.some(c => c.keyId === k.id)) d.chain.push({ keyId: k.id, model: '' }); });
    const status = publicCheck(await checkOne(vault, k.id));
    return ok({ added: { id: k.id, name: k.name, provider, masked: k.masked }, status, note: 'The original file was not changed. Consider removing the key from it.' });
  } catch (e) { return fail(e.message); }
});

server.registerTool('key_reminders', {
  description: 'Keys that expire or are due for rotation within N days (default: the app setting, 7), with a link to each provider’s API-key page.',
  inputSchema: { withinDays: z.number().int().min(0).max(365).optional() }
}, async ({ withinDays }) => {
  const d = vault.read();
  return ok(dueKeys(d.keys, { leadDays: withinDays ?? d.settings.reminderLeadDays ?? 7 }));
});

server.registerTool('set_key_rotation', {
  description: 'Set a key’s expiry date and/or rotation interval, or mark it as just rotated.',
  inputSchema: { key: z.string().min(1).max(MAX_REF), expiresAt: z.string().max(40).nullable().optional().describe('ISO date, or null to clear'),
    rotateEveryDays: z.number().int().min(0).max(3650).optional().describe('0 = no rotation reminder'), markRotated: z.boolean().optional() }
}, async ({ key, expiresAt, rotateEveryDays, markRotated }) => {
  const k = find(key); if (!k) return fail(`No key named or with id "${key}"`);
  if (expiresAt && Number.isNaN(Date.parse(expiresAt))) return fail('expiresAt is not a valid date');
  const changes = [expiresAt !== undefined && `expires ${expiresAt || 'never'}`, rotateEveryDays !== undefined && `rotate every ${rotateEveryDays || '–'} days`, markRotated && 'mark as just rotated'].filter(Boolean).join(', ');
  const ap = await approveWrite('set_rotation', { keyName: k.name, summary: `Change "${k.name}": ${changes}`.slice(0, 300) });
  if (!ap.approved) return notApproved(ap);
  const r = vault.updateKey(k.id, { expiresAt: expiresAt === undefined ? undefined : expiresAt, rotateEveryDays, markRotated });
  return ok({ id: r.id, name: r.name, expiresAt: r.expiresAt, rotateEveryDays: r.rotateEveryDays, rotatedAt: r.rotatedAt });
});

server.registerTool('list_combos', {
  description: 'Combos: your own named lists of keys and models. Send a combo name as the "model" to the gateway (/v1 or /anthropic) and its strategy picks which target goes first; the rest are fallbacks. Also lists the strategies.',
  inputSchema: {}
}, async () => ok({ combos: previewCombos(vault.read()), strategies: STRATEGIES }));

server.registerTool('set_combo', {
  description: `Create or replace a combo. Targets are saved keys (by name or id) with an optional model and weight (1-100, used by "weighted"). For context-fit, provide an explicit model and contextTokens per target. Strategies: ${STRATEGY_IDS.join(', ')}. Pass previousName to rename. Needs approval.`,
  inputSchema: {
    name: z.string().min(1).max(64), strategy: z.enum(STRATEGY_IDS).optional(), previousName: z.string().max(64).optional(),
    targets: z.array(z.object({ key: z.string().min(1).max(MAX_REF), model: z.string().max(200).optional(), weight: z.number().min(1).max(100).optional(), contextTokens: z.number().int().min(1).max(MAX_CONTEXT_TOKENS).optional() })).min(1).max(MAX_TARGETS)
  }
}, async ({ name, strategy = 'priority', previousName = '', targets }) => {
  const d = vault.read();
  const find = (ref) => d.keys.find(k => k.id === ref) || d.keys.find(k => k.name.toLowerCase() === String(ref).toLowerCase());
  const missing = targets.filter(t => !find(t.key)).map(t => t.key);
  if (missing.length) return fail(`No saved key called ${missing.map(m => `"${m}"`).join(', ')}. Use list_keys for names.`);
  const combo = { name, strategy, targets: targets.map(t => ({ keyId: find(t.key).id, model: t.model, weight: t.weight, contextTokens: t.contextTokens })) };
  let normalizedList;
  try { normalizedList = upsertCombo(d.settings.combos, combo, d.keys, previousName); } catch (e) { return fail(e.message); }
  const normalized = normalizedList.find(c => c.name.toLowerCase() === String(name).trim().toLowerCase()) || normalizedList[normalizedList.length - 1];
  const comboName = normalized?.name || String(name).trim();
  const comboStrategy = normalized?.strategy || strategy;
  const replaced = (s) => findCombo(s.combos || [], previousName || comboName);
  const existing = replaced(d.settings);
  const before = snapshot(existing);
  const targetLines = (normalized?.targets || []).map((t, i) => {
    const key = d.keys.find(k => k.id === t.keyId);
    return `${i + 1}. ${key?.name || t.keyId}${t.model ? ` / ${t.model}` : ''}${t.weight != null ? ` (weight ${t.weight})` : ''}${t.contextTokens != null ? ` (${t.contextTokens} tokens)` : ''}`;
  });
  const priorName = String(previousName || '').trim();
  const summary = priorName ? `Rename combo "${priorName}" to "${comboName}" (${comboStrategy})` : `${existing ? 'Replace' : 'Create'} combo "${comboName}" (${comboStrategy})`;
  const lines = [
    ...(priorName ? [`Existing combo: ${priorName}`] : []),
    `Combo: ${comboName} (${comboStrategy})`,
    ...targetLines
  ];
  const ap = await approveWrite('set_combo', { keyName: comboName, summary: summary.slice(0, 300), lines });
  if (!ap.approved) return notApproved(ap);
  saveIfUnchanged('This combo', replaced, before, (s, data) => { s.combos = upsertCombo(s.combos, combo, data.keys, previousName); });
  return ok(previewCombos(vault.read()).find(c => c.name.toLowerCase() === comboName.toLowerCase()));
});

server.registerTool('delete_combo', {
  description: 'Delete a combo by name. Needs approval.',
  inputSchema: { name: z.string().min(1).max(64) }
}, async ({ name }) => {
  const cur = vault.getSettings();
  try { removeCombo(cur.combos, name); } catch (e) { return fail(e.message); }
  const removed = (s) => findCombo(s.combos || [], name);
  const before = snapshot(removed(cur));
  const ap = await approveWrite('set_combo', { keyName: name, summary: `Delete combo "${name}"`.slice(0, 300) });
  if (!ap.approved) return notApproved(ap);
  saveIfUnchanged('This combo', removed, before, (s) => { s.combos = removeCombo(s.combos, name); });
  return ok({ deleted: name });
});

server.registerTool('get_model_routes', {
  description: `Smart-routing aliases (${ALIASES.join(', ')}) and the keys/models each resolves to right now. Send one as the "model" to the gateway.`,
  inputSchema: {}
}, async () => { const d = vault.read(); return ok(previewRoutes(d, d.settings.pricingOverrides)); });

server.registerTool('set_model_routes', {
  description: 'Override one alias with an ordered list of { provider, model }. ik:uncensored also requires the specific saved keyId and an exact model. An empty list disables that alias; other aliases return to automatic routing.',
  inputSchema: { alias: z.enum(ALIASES), entries: z.array(z.object({ provider: z.string().min(1).max(MAX_PROVIDER), model: z.string().max(200).optional(), keyId: z.string().max(MAX_REF).optional() })).max(MAX_LIST) }
}, async ({ alias, entries }) => {
  const start = vault.read();
  let clean; try { clean = cleanRouteEntries(entries, start.keys, alias); } catch (e) { return fail(e.message); }
  const route = (s) => s.routes?.[alias];
  const before = snapshot(route(start.settings));
  const routeLines = clean.length
    ? clean.flatMap((e, i) => {
      const key = e.keyId ? start.keys.find(k => k.id === e.keyId) : null;
      return splitLine(`${i + 1}. `, `${e.provider}${e.model ? ` / ${e.model}` : ' (provider default model)'}${e.keyId ? ` [key ${e.keyId}${key?.name ? ` · ${key.name}` : ''}]` : ''}`);
    })
    : [`Route: ${alias === EXPLICIT_ALIAS ? 'disabled' : 'automatic'}`];
  const summary = `Change the "${alias}" route to ${clean.map(e => `${e.provider}${e.model ? `/${e.model}` : ''}`).join(' → ') || (alias === EXPLICIT_ALIAS ? 'disabled' : 'automatic')}`;
  const ap = await approveWrite('set_chain', { keyName: alias, summary: summary.slice(0, 300), lines: [`Route: ${alias}`, ...routeLines] });
  if (!ap.approved) return notApproved(ap);
  saveIfUnchanged('This route', route, before, (s, data) => {
    const now = cleanRouteEntries(entries, data.keys, alias);   // a key may have been deleted meanwhile
    const routes = { ...(s.routes || {}) };
    if (now.length) routes[alias] = now; else delete routes[alias];
    s.routes = routes;
  });
  const d = vault.read();
  return ok(previewRoutes(d, d.settings.pricingOverrides).find(r => r.alias === alias));
});

server.registerTool('cache_stats', {
  description: 'Response-cache settings and statistics (hit rate, entries, size).',
  inputSchema: {}
}, async () => ok({ settings: vault.getSettings().cache, stats: cacheStats() }));

server.registerTool('configure_cache', {
  description: 'Turn the opt-in response cache on or off, set its TTL and size limit, or clear it. Only identical non-streaming requests are cached; clients opt out per request with "Cache-Control: no-store" or "x-infinitykeys-cache: off".',
  inputSchema: { enabled: z.boolean().optional(), ttlSeconds: z.number().int().min(10).max(30 * 86400).optional(), maxMb: z.number().min(1).max(2048).optional(), clear: z.boolean().optional() }
}, async ({ enabled, ttlSeconds, maxMb, clear }) => {
  const cur = vault.getSettings().cache || {};
  const next = { ...cur, ...(enabled !== undefined ? { enabled } : {}), ...(ttlSeconds ? { ttlSeconds } : {}), ...(maxMb ? { maxMb } : {}) };
  // Keeping more on disk (turning the cache on, a longer TTL, a bigger limit) needs approval; turning it down does not.
  if ((enabled === true && !cur.enabled) || ttlSeconds > (cur.ttlSeconds || 3600) || maxMb > (cur.maxMb || 50)) {
    const ap = await approveWrite('change_cache', { summary: `Response cache ${next.enabled ? 'on' : 'off'}, keep ${next.ttlSeconds || 3600}s, up to ${next.maxMb || 50} MB` });
    if (!ap.approved) return notApproved(ap);
  }
  saveIfUnchanged('Cache settings', (s) => s.cache || {}, snapshot(cur), (s) => { s.cache = next; });
  const removed = clear ? cacheClear() : 0;
  return ok({ settings: next, cleared: removed, stats: cacheStats() });
});

server.registerTool('configure_guardrails', {
  description: 'Read or change the gateway request checks. Without arguments, returns the current modes. Loosening any check requires approval in the app.',
  inputSchema: {
    secrets: z.enum(GUARD_MODES.secrets).optional(),
    pii: z.enum(GUARD_MODES.pii).optional(),
    injection: z.enum(GUARD_MODES.injection).optional()
  }
}, async args => {
  const patch = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined));
  const cur = guardrailSettings(vault.getSettings().guardrails);
  const next = { ...cur, ...patch };
  if (Object.keys(patch).every(k => cur[k] === next[k])) return ok(cur);
  const loose = guardrailsLoosened(cur, next);
  if (loose.length) {
    const summary = loose.map(k => `${k}: ${cur[k]} → ${next[k]}`).join(', ');
    const ap = await approveWrite('change_guardrails', { summary }, { alwaysAsk: true });
    if (!ap.approved) return notApproved(ap);
  }
  const stale = 'Guardrails changed while this request was pending. Review the current settings and try again.';
  try {
    vault.mutate(data => {
      if (JSON.stringify(guardrailSettings(data.settings.guardrails)) !== JSON.stringify(cur)) throw new Error(stale);
      data.settings.guardrails = next;
    });
  } catch (e) {
    if (e.message === stale) return fail(stale);
    throw e;
  }
  return ok(next);
});

server.registerTool('search_audit', {
  description: 'Search the audit trail: which agent or unique key used which provider and key, when, tokens, estimated cost and status. Also records raw-secret requests and unique-key changes. Never contains secrets.',
  inputSchema: { query: z.string().max(500).optional(), agent: z.string().max(MAX_REF).optional().describe('Agent id or label'), provider: z.string().max(MAX_PROVIDER).optional(),
    event: z.string().max(100).optional().describe('request, blocked, secret_access, scoped_key_created, scoped_key_revoked, server_control'),
    status: z.string().max(100).optional().describe('ok, error, or an HTTP status'), since: z.string().max(40).optional(), until: z.string().max(40).optional(),
    limit: z.number().int().min(1).max(500).optional() }
}, async ({ query, agent, provider, event, status, since, until, limit }) => ok(searchAudit({ q: query, agent, provider, event, status, since, until, limit: limit || 50 })));

// ---- linked GPU servers (Thunder Compute / RunPod) ------------------------------------------
// Listing is read-only and always available. Starting and stopping are gated by Settings →
// Agent Workspace's "Let agents start and stop linked servers" (agentServerControl, default off):
// Stop deletes a Thunder instance, so an agent must never be able to do that uninvited. This
// controller never arms the idle auto-stop — only the app's gateway counts use, so an idle tick
// here would stop a server the app is actively using.
import { createServerControl } from '../core/server-control.js';
import { createUse } from '../core/server-use.js';
import { pathToFileURL, fileURLToPath } from 'node:url';
const serverUse = createUse();
// Test-only fake hosts: only inside a Node test-runner child AND a file under this repo's test/fixtures.
const mockHostsRoot = (() => {
  try { return fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures')); }
  catch { return null; }
})();
function testOnlyMockHostsPath(raw) {
  if (!process.env.NODE_TEST_CONTEXT || typeof raw !== 'string' || !raw || !mockHostsRoot) return null;
  try {
    const real = fs.realpathSync(path.resolve(raw));
    return fs.statSync(real).isFile() && real.startsWith(mockHostsRoot + path.sep) ? real : null;
  } catch { return null; }
}
let mockHosts = null;
const mockHostsPath = testOnlyMockHostsPath(process.env.INFINITYKEYS_MOCK_HOSTS);
if (mockHostsPath) {
  try {
    const mod = await import(pathToFileURL(mockHostsPath).href);
    if (mod && typeof mod === 'object' && !Array.isArray(mod)) mockHosts = mod;
  } catch { mockHosts = null; }
}
const mockFetch = mockHosts && typeof mockHosts.fetch === 'function' ? (...a) => mockHosts.fetch(...a) : null;
let serverControl = null;
const servers = () => (serverControl ||= createServerControl({
  getVault: () => vault, use: serverUse, notify: () => {}, onChange: () => {},
  ...(mockHosts ? { fetchImpl: mockFetch ?? fetch, hostFor: (link, token) => {
    const factory = link.host === 'thunder' ? mockHosts.thunder : link.host === 'runpod' ? mockHosts.runpod : null;
    if (typeof factory !== 'function') throw new Error('The test mock host is not available.');
    return factory({ token, fetchImpl: mockFetch ?? fetch });
  } } : {})
}));
const publicServer = (k) => ({ keyId: k.id, register: regLabel(k.regNo) || null, name: k.name, host: k.server.host,
  state: k.server.state, idleMinutes: k.server.idleMinutes ?? 0, message: plain(k.server.message || '', 300), busy: servers().busy(k.id) });
const serverGate = () => vault.getSettings().agentServerControl === true ? null
  : fail('Starting and stopping servers from agents is off. Turn on "Let agents start and stop linked servers" in InfinityKeys → Agent Workspace → Tools & Permissions.');

server.registerTool('list_servers', {
  description: 'List the GPU servers linked to keys (Thunder Compute / RunPod): each one\'s state (stopped, starting, running, stopping, failed), idle auto-stop minutes, last message, and whether an operation is running. Read-only; no switch needed.',
  inputSchema: {}
}, async () => ok(vault.listKeys().filter(k => k.server).map(publicServer)));

server.registerTool('server_start', {
  description: 'Start the GPU server linked to a key (Thunder Compute or RunPod). Needs "Let agents start and stop linked servers" in InfinityKeys → Agent Workspace → Tools & Permissions. Returns at once with the state "starting"; poll list_servers until it says running (or failed, with the host\'s reason). Thunder needs a ready snapshot of the linked name; a RunPod pod whose machine is full may be recreated on another machine at a different price (it is stopped at once if dearer).',
  inputSchema: { key: z.string().min(1).max(MAX_REF).describe('Key id or name whose server to start') }
}, async ({ key }) => {
  const gate = serverGate(); if (gate) return gate;
  const k = find(key);
  if (!k?.server) return fail(`No key named or with id "${key}" is linked to a server.`);
  if (servers().busy(k.id)) return fail(`${k.name}'s server is still busy (${vault.getKey(k.id).server.state}). Poll list_servers.`);
  const p = servers().start(k.id);
  p.catch(e => { try { if (!vault.getKey(k.id)?.server?.message) vault.patchServer(k.id, { message: e.message }); } catch {} });
  appendAudit({ event: 'server_control', agent: 'mcp', agentLabel: 'MCP agent', keyId: k.id, keyName: k.name, ok: true, action: 'start' });
  await new Promise(r => setTimeout(r, 0));   // let the operation claim the key before reporting its state
  return ok({ ...publicServer(vault.getKey(k.id)), note: 'Starting in the background. Poll list_servers until the state is running or failed.' });
});

server.registerTool('server_stop', {
  description: 'Stop the GPU server linked to a key. Needs "Let agents start and stop linked servers" in InfinityKeys → Agent Workspace → Tools & Permissions. Thunder Compute is stopped by deleting the instance, and only when a ready snapshot of the linked name exists (changes after that snapshot are lost); a stopped RunPod pod still bills for its disk. Returns at once with the state "stopping"; poll list_servers until it says stopped.',
  inputSchema: { key: z.string().min(1).max(MAX_REF).describe('Key id or name whose server to stop') }
}, async ({ key }) => {
  const gate = serverGate(); if (gate) return gate;
  const k = find(key);
  if (!k?.server) return fail(`No key named or with id "${key}" is linked to a server.`);
  if (servers().busy(k.id)) return fail(`${k.name}'s server is still busy (${vault.getKey(k.id).server.state}). Poll list_servers.`);
  const p = servers().stop(k.id);
  p.catch(e => { try { if (!vault.getKey(k.id)?.server?.message) vault.patchServer(k.id, { message: e.message }); } catch {} });
  appendAudit({ event: 'server_control', agent: 'mcp', agentLabel: 'MCP agent', keyId: k.id, keyName: k.name, ok: true, action: 'stop' });
  await new Promise(r => setTimeout(r, 0));   // let the operation claim the key before reporting its state
  return ok({ ...publicServer(vault.getKey(k.id)), note: 'Stopping in the background. Poll list_servers until the state is stopped (or failed, with the reason).' });
});

const REMOTE_SCHEMA_KEYS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'minItems', 'maxItems', 'minLength', 'maxLength', 'format', 'enum', 'const', 'minimum', 'maximum', 'nullable', 'anyOf', 'oneOf']);
const SAFE_PROPERTY_NAME = /^[A-Za-z0-9_.-]{1,80}$/;
const primitiveValue = (v) => v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** Keep only bounded, typed MCP ToolAnnotations fields from an external server. */
function safeRemoteAnnotations(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const key of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint']) {
    if (typeof value[key] === 'boolean') out[key] = value[key];
  }
  if (typeof value.title === 'string') {
    const title = plain(value.title, 120);
    if (title) out.title = title;
  }
  return Object.keys(out).length ? out : null;
}

/** Keep the JSON-Schema subset jsonSchemaToZod understands, with bounded metadata. */
function safeRemoteSchema(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || depth > 14) return {};
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'description' || key === 'title') {
      if (typeof value === 'string') {
        const text = plain(value, key === 'title' ? 120 : 300);
        if (text) out[key] = text;
      }
      continue;
    }
    if (!REMOTE_SCHEMA_KEYS.has(key)) continue;
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const props = {};
      for (const [name, prop] of Object.entries(value).slice(0, 100)) if (SAFE_PROPERTY_NAME.test(name)) props[name] = safeRemoteSchema(prop, depth + 1);
      out.properties = props;
    } else if (key === 'required' && Array.isArray(value)) {
      out.required = value.filter(x => typeof x === 'string' && SAFE_PROPERTY_NAME.test(x)).slice(0, 100);
    } else if (key === 'enum' && Array.isArray(value)) {
      out.enum = value.filter(primitiveValue).slice(0, 100);
    } else if (key === 'const') {
      if (primitiveValue(value)) out.const = value;
    } else if (key === 'anyOf' || key === 'oneOf') {
      if (Array.isArray(value)) out[key] = value.slice(0, 50).map(v => safeRemoteSchema(v, depth + 1));
    } else if (key === 'items') {
      out.items = Array.isArray(value) ? safeRemoteSchema(value[0] || {}, depth + 1) : safeRemoteSchema(value, depth + 1);
    } else if (key === 'additionalProperties') {
      if (typeof value === 'boolean') out.additionalProperties = value;
      else if (value && typeof value === 'object' && !Array.isArray(value)) out.additionalProperties = safeRemoteSchema(value, depth + 1);
    } else if (key === 'nullable') {
      if (typeof value === 'boolean') out.nullable = value;
    } else if (key === 'type' || key === 'format') {
      if (typeof value === 'string' && value.length <= 40) out[key] = value;
    } else if (key === 'minItems' || key === 'maxItems' || key === 'minLength' || key === 'maxLength') {
      if (Number.isInteger(value) && value >= 0 && value <= 1_000_000) out[key] = value;
    } else if (key === 'minimum' || key === 'maximum') {
      if (typeof value === 'number' && Number.isFinite(value)) out[key] = value;
    }
  }
  return out;
}

async function registerZaiTools() {
  if (unlockState === 'needs-passphrase' || unlockState === 'wrong') return;
  const data = vault.read();
  const selected = resolveZaiKey(data.keys, vault.getSettings().zaiMcpKeyId);
  if (!selected) return;
  for (const service of ZAI_MCP_SERVICES) {
    let client;
    let transport;
    try {
      ({ client, transport } = connectZaiService(service, selected.secret, MCP_VERSION));
      await client.connect(transport);
      const { tools = [] } = await client.listTools();
      const callZai = createZaiToolHandler({
        getSelectedKey: () => resolveZaiKey(vault.read().keys, vault.getSettings().zaiMcpKeyId),
        expectedId: selected.id,
        expectedSecret: selected.secret,
        client,
        serviceLabel: service.label,
        fail
      });
      for (const [index, remote] of tools.entries()) {
        if (!remote || typeof remote.name !== 'string' || !remote.name) continue;
        let localName = zaiToolName(service.id, remote.name);
        if (index) localName = `${localName}_${index}`.slice(0, 120);
        const sourceTitle = typeof remote.title === 'string' && remote.title.trim() ? remote.title : remote.name;
        const title = plain(`Z.ai ${service.label}: ${plain(sourceTitle, 120)}`, 200);
        const sourceDescription = typeof remote.description === 'string' && remote.description.trim() ? remote.description : `Z.ai ${service.label} tool.`;
        const description = `${plain(sourceDescription, 1800) || `Z.ai ${service.label} tool.`} Uses the Z.ai key selected in InfinityKeys.`;
        const annotations = safeRemoteAnnotations(remote.annotations);
        const inputSchema = safeRemoteSchema(remote.inputSchema && typeof remote.inputSchema === 'object' && !Array.isArray(remote.inputSchema) ? remote.inputSchema : { type: 'object', properties: {} });
        server.registerTool(localName, {
          title,
          description,
          inputSchema: jsonSchemaToZod(inputSchema),
          ...(annotations ? { annotations } : {})
        }, async args => {
          const result = await callZai(remote.name, args);
          if (result && typeof result === 'object' && !Array.isArray(result) && Object.hasOwn(result, '_meta')) {
            const { _meta: _ignored, ...safeResult } = result;
            return safeResult;
          }
          return result;
        });
      }
      if (!tools.length) await client.close();
    } catch {
      try { await client?.close(); } catch { /* ignore */ }
      process.stderr.write(`infinitykeys mcp: Z.ai ${service.label} tools could not load. Check the selected Z.ai key and service access.\n`);
    }
  }
}

await registerZaiTools();
await server.connect(new StdioServerTransport());
