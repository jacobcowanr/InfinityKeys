// The monitor agent: InfinityKeys gathers a secret-free snapshot (health report, fallback chain, recent
// gateway activity, spend, reminders, free providers) and hands it to the agent you pick to write a report.
// Choices:
//   - universal       the InfinityKeys gateway with the universal key (auto-failover across your chain)
//   - key:<id>        one saved API key, called directly at its provider's chat /v1 endpoint
//   - cli:<agent>     a subscription CLI that is already signed in on this Mac (Claude Code, Codex, Hermes, Grok Build).
//                     InfinityKeys only runs the CLI; it never reads, copies or stores that CLI's login.
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { mcpConfigFile, mcpServerScript, profileId, DEFAULT_PROFILE } from '../core/paths.js';
import { healthReport } from '../core/health.js';
import { readGatewayLog, errorCategory } from '../core/gateway.js';
import { usageSummary, capStatus } from '../core/usage.js';
import { dueKeys } from '../core/reminders.js';
import { loadProviders, isTypeSafeCredential, isDirectNonChatCredential, keyDestinationConfirmed } from '../core/providers.js';
import { fetchSameOrigin } from '../core/net.js';

export const MONITOR_AGENT = 'Agent Monitor';

/** Read-only MCP tools an agent needs to do the same review interactively (listed in the app). */
export const MONITOR_TOOLS = ['check_all_keys', 'health_report', 'list_keys', 'get_fallback_chain', 'gateway_activity', 'list_free_providers',
  'usage_summary', 'key_reminders', 'list_scoped_keys'];

export const MONITOR_PROMPT = `You are InfinityKeys's monitoring agent. Everything you need is in the JSON snapshot below. Do not run tools,
shell commands or web requests, and never print secret values (the snapshot contains none).
Write a short report in Markdown with these sections:
## Status: one line, OK / NEEDS ATTENTION / CRITICAL.
## Broken keys: invalid, out-of-credit or erroring keys and what to do about each. Give each one its direct
   replacement link from health.brokenKeys[].keyPageUrl as a Markdown link, e.g. [Get a new Groq key](url).
## Universal key and fallback chain: single points of failure, ordering advice, recent failovers from gatewayActivity.
## Spend and reminders: today's and this month's estimated spend, any cap warnings, and keys due to expire or rotate (with key-page links).
## Suggestions: up to 3 free providers (from freeProviders) worth adding as backups, with their signup links.
Be concise.`;

const HOME = os.homedir();
const EXTRA_PATH = [path.join(HOME, '.local/bin'), path.join(HOME, '.hermes/bin'), path.join(HOME, '.hermes/hermes-agent/.hermes/bin'),
  '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'];

/** Path to an executable on this Mac, or null. INFINITYKEYS_<NAME>_BIN overrides (e.g. INFINITYKEYS_CLAUDE_BIN). */
export function findBin(name) {
  const env = process.env[`INFINITYKEYS_${name.toUpperCase()}_BIN`];
  const candidates = [env, ...EXTRA_PATH.map(d => path.join(d, name))].filter(Boolean);
  for (const c of candidates) { try { fs.accessSync(c, fs.constants.X_OK); return c; } catch {} }
  try { return execFileSync('/bin/zsh', ['-lc', `whence -p ${name}`], { encoding: 'utf8', timeout: 5000 }).trim() || null; } catch { return null; }
}
export const findHermes = () => findBin('hermes');

// Subscription CLIs. `signIn` lists files whose *existence* means the CLI has been signed in; they are never opened.
// Each CLI gets the prompt on stdin, runs non-interactively, and is told not to use tools.
export const SUBSCRIPTION_AGENTS = [
  { id: 'claude', name: 'Claude Code', plan: 'Claude Pro / Max subscription', bin: 'claude', signIn: ['.claude.json', '.claude/.credentials.json'],
    signInHint: 'Run `claude` once and log in with your Claude account.', models: ['sonnet', 'opus', 'haiku'], defaultModel: 'sonnet',
    args: (m) => ['-p', '--output-format', 'text', '--max-turns', '1', '--disallowedTools', 'Bash,Edit,Write,WebFetch,WebSearch', ...(m ? ['--model', m] : [])] },
  { id: 'codex', name: 'OpenAI Codex CLI', plan: 'ChatGPT Plus / Pro subscription', bin: 'codex', signIn: ['.codex/auth.json'],
    signInHint: 'Run `codex login` and sign in with ChatGPT.', models: ['gpt-5', 'gpt-5-codex', 'o4-mini'], defaultModel: '',
    args: (m) => ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--color', 'never', ...(m ? ['-m', m] : []), '-'] },
  { id: 'hermes', name: 'Hermes Agent', plan: 'Uses Hermes’s own provider (e.g. Nous Portal login)', bin: 'hermes', signIn: ['.hermes/config.yaml'],
    signInHint: 'Run `hermes model` to pick a provider (Nous Portal or another).', models: [], defaultModel: '',
    args: (m) => hermesArgs({ model: m }) },
  // Grok Build reads its prompt from a file, not stdin, so `promptFile: true` writes the snapshot to a
  // temporary 0600 file and passes only that path on the command line. `dontAsk` denies any tool that
  // would need approval, which keeps the run to one model call.
  { id: 'grok', name: 'Grok Build', plan: 'Grok subscription (signed in with `grok`)', bin: 'grok', signIn: ['.grok/auth.json'],
    signInHint: 'Run `grok` once and sign in.', models: [], defaultModel: '', promptFile: true,
    args: (m) => ['--no-plan', '--no-subagents', '--permission-mode', 'dontAsk', '--output-format', 'plain', ...(m ? ['-m', m] : [])] }
];
export const subscriptionAgent = (id) => SUBSCRIPTION_AGENTS.find(a => a.id === id) || null;

/** Is the CLI installed, and does it look signed in? (file existence only; nothing is read) */
export function detectSubscriptions({ find = findBin, exists = (f) => fs.existsSync(f), home = HOME } = {}) {
  return SUBSCRIPTION_AGENTS.map(a => {
    const bin = find(a.bin);
    const signedIn = !!bin && a.signIn.some(f => exists(path.join(home, f)));
    return { id: `cli:${a.id}`, name: a.name, plan: a.plan, installed: !!bin, path: bin || null, signedIn,
      status: !bin ? 'not installed' : signedIn ? 'ready' : 'not signed in', hint: bin ? (signedIn ? '' : a.signInHint) : `Install ${a.name} to use your subscription.`,
      models: a.models, defaultModel: a.defaultModel };
  });
}

/** Secret-free snapshot handed to the monitor agent. */
export function monitorSnapshot(vault) {
  const d = vault.read();
  const free = loadProviders().providers.filter(p => p.free && p.openaiBaseUrl && !d.keys.some(k => k.provider === p.id))
    .slice(0, 12).map(p => ({ id: p.id, name: p.name, signupUrl: p.signupUrl }));
  // Activity goes out as event types, routes and status codes only: no request paths or URLs, and each failed
  // attempt as a status code or a short error category, never a provider's message.
  const strip = ({ at, type, key, provider, route, attempts }) => ({ at, type, key, provider, route,
    ...(attempts ? { attempts: attempts.map(a => ({ key: a.key, provider: a.provider, ...(a.status != null ? { status: a.status } : {}),
      ...(a.reason ? { reason: a.reason } : {}), ...(a.error ? { error: errorCategory(a.error) } : {}) })) } : {}) });
  // Broken keys keep their state (invalid, no_credits…) but not the provider's error text.
  const health = healthReport(vault);
  health.brokenKeys = health.brokenKeys.map(({ message, ...k }) => k);
  return {
    generatedAt: new Date().toISOString(),
    health,
    chain: d.chain.map((c, i) => { const k = d.keys.find(x => x.id === c.keyId); return k ? { position: i + 1, name: k.name, provider: k.provider, model: c.model, state: k.status?.state } : null; }).filter(Boolean),
    gatewayActivity: readGatewayLog(60).map(strip),
    spend: { today: usageSummary('today').total, month: usageSummary('month').total, caps: capStatus(d.settings.caps) },
    reminders: dueKeys(d.keys, { leadDays: d.settings.reminderLeadDays ?? 7 }),
    scopedKeys: d.scopedKeys.map(s => ({ label: s.label, revoked: !!s.revokedAt, expiresAt: s.expiresAt, lastUsedAt: s.lastUsedAt })),
    freeProviders: free
  };
}

/**
 * argv for a one-shot Hermes run. The prompt goes on stdin (--query-file -), never on the command line.
 * A key is never put in argv (it would show in `ps`): with a gateway, the key goes in the child's
 * environment instead (see hermesEnv).
 */
export function hermesArgs({ gateway = null, model = '' } = {}) {
  const a = ['chat', '--query-file', '-', '--oneshot', '-Q', '--format', 'text', '--ignore-rules', '--source', 'tool', '--max-turns', '3', '--run-budget', '300'];
  if (gateway) a.push('--provider', 'custom', '--base-url', `${gateway.baseUrl}/v1`, '-m', model || 'auto');
  else if (model) a.push('-m', model);
  return a;
}
/** Environment for a Hermes run through the gateway: Hermes's custom provider reads these variables. */
export function hermesEnv({ gateway = null } = {}) {
  return gateway?.key ? { CUSTOM_API_KEY: gateway.key, OPENAI_API_KEY: gateway.key } : {};
}

/** config.yaml snippet that gives Hermes the InfinityKeys MCP tools (shown to copy; never written). */
function hermesMcpYaml(l) {
  const env = Object.entries(l.env);
  return ['# ~/.hermes/config.yaml (merge under mcp_servers:)', 'mcp_servers:', '  infinitykeys:', `    command: ${JSON.stringify(l.command)}`,
    `    args: ${JSON.stringify(l.args)}`, ...(env.length ? ['    env:', ...env.map(([k, v]) => `      ${k}: "${v}"`)] : [])].join('\n');
}

export function mcpLaunch() {
  const isElectron = !!process.versions.electron;
  return {
    command: process.execPath,
    // The default profile keeps the plain command; any other profile is pinned with --profile.
    args: [mcpServerScript(), ...(profileId() !== DEFAULT_PROFILE ? ['--profile', profileId()] : [])],
    // A second install (own data folder / Keychain item) must hand the same pointers to the agents it
    // configures, or their MCP server would open the main app's vault instead.
    env: { ...(isElectron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
      ...(process.env.INFINITYKEYS_HOME ? { INFINITYKEYS_HOME: process.env.INFINITYKEYS_HOME } : {}),
      ...(process.env.INFINITYKEYS_KEYCHAIN_SERVICE ? { INFINITYKEYS_KEYCHAIN_SERVICE: process.env.INFINITYKEYS_KEYCHAIN_SERVICE } : {}) }
  };
}

export function writeMcpConfig() {
  const launch = mcpLaunch();
  const cfg = { mcpServers: { infinitykeys: { type: 'stdio', ...launch } } };
  fs.writeFileSync(mcpConfigFile(), JSON.stringify(cfg, null, 2), { mode: 0o600 });
  return mcpConfigFile();
}

export function mcpSnippets() {
  const l = mcpLaunch();
  const q = s => (/[\s"']/.test(s) ? `"${s}"` : s);
  const envFlags = Object.entries(l.env).map(([k, v]) => `-e ${k}=${v} `).join('');
  const hasEnv = Object.keys(l.env).length > 0;
  const json = JSON.stringify({ mcpServers: { infinitykeys: { command: l.command, args: l.args, ...(hasEnv ? { env: l.env } : {}) } } }, null, 2);
  // Codex CLI and Grok Build both take [mcp_servers.<name>] TOML (different files).
  const toml = ['[mcp_servers.infinitykeys]', `command = ${JSON.stringify(l.command)}`, `args = ${JSON.stringify(l.args)}`,
    ...(hasEnv ? ['[mcp_servers.infinitykeys.env]', ...Object.entries(l.env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`)] : [])].join('\n');
  return {
    hermesYaml: hermesMcpYaml(l),
    claudeCode: `claude mcp add infinitykeys --scope user ${envFlags}-- ${q(l.command)} ${l.args.map(q).join(' ')}`,
    json,
    codexToml: toml,
    grokToml: toml,
    opencode: JSON.stringify({ mcp: { infinitykeys: { type: 'local', command: [l.command, ...l.args], ...(hasEnv ? { environment: l.env } : {}) } } }, null, 2),
    openclaw: JSON.stringify({ mcp: { servers: { infinitykeys: { transport: 'stdio', command: l.command, args: l.args, ...(hasEnv ? { env: l.env } : {}) } } } }, null, 2),
    gemini: JSON.stringify({ mcpServers: { infinitykeys: { command: l.command, args: l.args, ...(hasEnv ? { env: l.env } : {}), trust: true } } }, null, 2),
    antigravity: json,
    zcode: JSON.stringify({ mcp: { servers: { infinitykeys: { command: l.command, args: l.args, ...(hasEnv ? { env: l.env } : {}) } } } }, null, 2),
    dshYaml: ['# DeepSeek Harness (DSH): add as an MCP-client plugin entry', '- id: mcp-infinitykeys',
      "  name: '@deepseek-ai/dsh-mcp-client'", '  config:', '    serverName: infinitykeys', '    transport: stdio',
      `    command: ${JSON.stringify(l.command)}`, `    args: ${JSON.stringify(l.args)}`,
      ...(hasEnv ? ['    env:', ...Object.entries(l.env).map(([k, v]) => `      ${k}: ${JSON.stringify(v)}`)] : []),
      '# This one entry carries every InfinityKeys MCP tool, including list_servers. With "Let agents',
      '# start and stop linked servers" on (Agent Workspace → Tools & Permissions), DSH can also start and stop the GPU servers',
      '# behind your uncensored models with server_start / server_stop.'].join('\n')
  };
}

/**
 * Everything the monitor picker can offer, without secrets:
 *   universal: the gateway (needs at least one key in the chain),
 *   keys: saved chain-ready keys grouped by provider (same rule as the chain picker),
 *   subscriptions: installed / signed-in CLIs.
 */
export function monitorOptions(vault, detect = {}) {
  const d = vault.read();
  return {
    universal: { id: 'universal', name: 'Universal key (auto-failover)', available: d.chain.length > 0,
      models: ['auto', 'ik:cheap', 'ik:fast', 'ik:best', 'ik:free'], defaultModel: 'auto' },
    keys: vault.chainOptions().map(g => ({ ...g, defaultModel: loadProviders().providers.find(p => p.id === g.provider)?.defaultModel || '',
      keys: g.keys.map(k => ({ ...k, id: `key:${k.id}` })) })),
    subscriptions: detectSubscriptions(detect)
  };
}

export const DEFAULT_MONITOR = { agent: 'universal', model: '' };

/** Validate a picker choice against what exists right now. */
export function normalizeMonitorChoice(choice = {}, vault) {
  const agent = String(choice.agent || 'universal');
  const model = String(choice.model || '').trim().slice(0, 120);
  if (model && !/^[\w.:/@+-]+$/.test(model)) throw new Error('That model name has characters that are not allowed.');
  if (agent === 'universal') return { agent, model };
  if (agent.startsWith('cli:')) { if (!subscriptionAgent(agent.slice(4))) throw new Error('Unknown monitor agent'); return { agent, model }; }
  if (agent.startsWith('key:')) {
    const k = vault.read().keys.find(x => x.id === agent.slice(4));
    if (!k) throw new Error('That key is no longer saved. Pick another one.');
    if (!vault.constructor.chainable(k)) throw new Error(`"${k.name}" is not a chain-ready key.`);
    return { agent, model };
  }
  throw new Error('Unknown monitor agent');
}

function buildQuery(prompt, snapshot) { return `${prompt}\n\nSnapshot:\n\`\`\`json\n${JSON.stringify(snapshot, null, 1)}\n\`\`\`\n`; }

/** One chat-completions call (universal key through the gateway, or one saved key at its provider). */
async function runChat({ url, key, model, query, fetchImpl, timeoutMs, extraHeaders = {} }) {
  const body = { messages: [{ role: 'user', content: query }], ...(model ? { model } : {}) };
  const r = await fetchSameOrigin(fetchImpl, url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}`, ...extraHeaders },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  if (!r.ok) return { ok: false, output: `The provider answered ${r.status}: ${(j?.error?.message || text || '').slice(0, 400)}` };
  const out = j?.choices?.[0]?.message?.content;
  return out ? { ok: true, output: String(out).slice(0, 20000) } : { ok: false, output: 'The provider returned no text.' };
}

function runCli({ bin, args, query, spawnImpl, timeoutMs, onOutput, label, extraEnv = {}, stdinText = query }) {
  return new Promise(resolve => {
    const env = { ...process.env, PATH: [...EXTRA_PATH, process.env.PATH || ''].join(':'), NO_COLOR: '1', ...extraEnv };   // keys only ever via env, never argv
    delete env.ELECTRON_RUN_AS_NODE;
    let child;
    try { child = spawnImpl(bin, args, { env, cwd: HOME, stdio: ['pipe', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ ok: false, output: `Failed to start ${label}: ${e.message}` }); }
    let out = ''; let err = ''; let settled = false;
    const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch {} }, timeoutMs);
    const finish = (r) => { if (settled) return; settled = true; clearTimeout(timer); resolve(r); };
    child.stdout.on('data', c => { out += c; onOutput?.(String(c)); });
    child.stderr.on('data', c => { err += c; });
    child.on('close', code => finish({ ok: code === 0, exitCode: code, output: (out.trim() || err.trim() || '(no output)').slice(0, 20000) }));
    child.on('error', e => finish({ ok: false, output: `Failed to start ${label}: ${e.message}` }));
    child.stdin.on('error', () => {});
    child.stdin.end(stdinText ?? undefined);
  });
}

/**
 * Run the monitor once with the chosen agent ({ agent, model }, defaults to the saved choice).
 * `gateway` ({ baseUrl, key }) is needed for 'universal'. spawnImpl / fetchImpl / find are injectable for tests.
 */
export async function runMonitor({ vault, choice, prompt = MONITOR_PROMPT, timeoutMs = 6 * 60 * 1000, onOutput, gateway = null,
  spawnImpl = spawn, fetchImpl = fetch, find = findBin } = {}) {
  const startedAt = new Date().toISOString();
  const c = { ...DEFAULT_MONITOR, ...(choice || vault?.getSettings().monitor || {}) };
  let label = 'Agent Monitor';
  const done = (r) => { const rep = { agent: label, ...(c.model ? { model: c.model } : {}), ...r, startedAt, finishedAt: new Date().toISOString() }; vault?.addReport(rep); return rep; };
  let snapshot;
  try { snapshot = monitorSnapshot(vault); } catch (e) { return done({ ok: false, output: `Could not read the vault: ${e.message}` }); }
  const query = buildQuery(prompt, snapshot);
  try {
    if (c.agent === 'universal') {
      label = 'Universal key (auto-failover)';
      if (!gateway) return done({ ok: false, output: 'The gateway is not running, so the universal key cannot be used. Start it on the Universal Key page or pick another agent.' });
      const r = await runChat({ url: `${gateway.baseUrl}/v1/chat/completions`, key: gateway.key, model: c.model || 'auto', query, fetchImpl, timeoutMs,
        extraHeaders: { 'x-infinitykeys-cache': 'off', 'x-infinitykeys-agent': 'monitor' } });
      if (r.ok) onOutput?.(r.output);
      return done(r);
    }
    if (c.agent.startsWith('key:')) {
      const k = vault.getKey(c.agent.slice(4));
      if (!k) return done({ ok: false, output: 'The key picked for the monitor is no longer saved. Pick another agent.' });
      if (isTypeSafeCredential(k)) return done({ ok: false, output: 'TypeSafe is a decision API, not a chat provider for Agent Monitor. Pick a different key.' });
      if (isDirectNonChatCredential(k)) return done({ ok: false, output: 'That key is stored only, never used for AI requests. Pick a different key.' });
      const p = loadProviders().providers.find(x => x.id === k.provider);
      if (!keyDestinationConfirmed(k, p)) return done({ ok: false, output: 'Not run: confirm this key’s destination before sending the credential.' });
      const base = (k.baseUrl || p?.openaiBaseUrl || '').replace(/\/$/, '');
      label = `${p?.name || k.provider} · ${k.name}`;
      if (!/^https:\/\//.test(base)) return done({ ok: false, output: `${label} has no HTTPS chat /v1 endpoint.` });
      const r = await runChat({ url: `${base}/chat/completions`, key: k.secret, model: c.model || p?.defaultModel || '', query, fetchImpl, timeoutMs,
        ...(k.provider === 'opencode-go' ? { extraHeaders: { 'x-opencode-session': `ses_${crypto.randomUUID().replace(/-/g, '')}` } } : {}) });
      if (r.ok) onOutput?.(r.output);
      return done(r);
    }
    const a = subscriptionAgent(c.agent.replace(/^cli:/, ''));
    if (!a) return done({ ok: false, output: 'Unknown monitor agent. Pick one on the Agent Monitor page.' });
    label = `${a.name} (subscription)`;
    const bin = find(a.bin);
    if (!bin) return done({ ok: false, output: `${a.name} is not installed on this Mac. ${a.signInHint}` });
    const args = a.args(c.model || a.defaultModel);
    let promptFile = null;
    if (a.promptFile) {
      // The snapshot contains no secrets, but keep it out of the process list (`ps`) all the same.
      promptFile = path.join(os.tmpdir(), `infinitykeys-monitor-${process.pid}-${Date.now()}.txt`);
      fs.writeFileSync(promptFile, query, { mode: 0o600 });
      args.push('--prompt-file', promptFile);
    }
    try {
      return done(await runCli({ bin, args, query, spawnImpl, timeoutMs, onOutput, label: a.name,
        stdinText: a.promptFile ? null : query }));
    } finally { if (promptFile) { try { fs.unlinkSync(promptFile); } catch {} } }
  } catch (e) {
    return done({ ok: false, output: `${label} failed: ${e.name === 'TimeoutError' ? 'timed out' : e.message}` });
  }
}
