// `infinitykeys run <tool>` and `infinitykeys configure <tool>`: point a coding agent at the local gateway.
// run starts the tool with the gateway settings for that one launch (environment variables or launch flags);
// nothing is saved. configure writes the tool's own config file, after backing up the old one.
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';

// Each format was checked against the released tool: Claude Code 2.1, Codex CLI 0.174, OpenCode 2.3, Hermes Agent 1.0,
// Gemini CLI 0.72.
// Aider, Qwen Code, Goose and Gemini CLI use the environment variables their documentation lists.
export const TOOLS = {
  claude:   { name: 'Claude Code', bin: 'claude', configure: true },
  codex:    { name: 'Codex CLI', bin: 'codex', configure: true },
  gemini:   { name: 'Gemini CLI', bin: 'gemini', configure: true },
  opencode: { name: 'OpenCode', bin: 'opencode', configure: true },
  hermes:   { name: 'Hermes Agent', bin: 'hermes', configure: true },
  dsh:      { name: 'DeepSeek Harness', bin: 'dsh', configure: true },
  aider:    { name: 'Aider', bin: 'aider' },
  qwen:     { name: 'Qwen Code', bin: 'qwen' },
  goose:    { name: 'Goose', bin: 'goose' }
};
const ALIASES = { 'claude-code': 'claude', 'codex-cli': 'codex', 'qwen-code': 'qwen', 'gemini-cli': 'gemini', 'deepseek-harness': 'dsh', dssh: 'dsh' };

/** The tool id for a name the user typed, or null. */
export function toolId(name = '') {
  const n = String(name).toLowerCase();
  return TOOLS[n] ? n : ALIASES[n] || null;
}

// The env var the universal key travels in, so it never appears on a command line (other programs can read those).
export const KEY_ENV = 'INFINITYKEYS_API_KEY';

const tomlStr = (s) => `'${String(s).replace(/'/g, '')}'`;   // TOML literal string: no quoting a Windows shell could break

/**
 * How to launch `tool` against the gateway: { bin, args, env: { set, unset }, note }.
 * baseUrl like http://127.0.0.1:8790 (no trailing slash). args are the user's own extra arguments.
 */
export function launchPlan(tool, { baseUrl, key, model = 'auto', args = [] }) {
  const v1 = `${baseUrl}/v1`;
  const set = { [KEY_ENV]: key }; const unset = [];
  const m = model || 'auto';
  switch (tool) {
    case 'claude':
      set.ANTHROPIC_BASE_URL = `${baseUrl}/anthropic`; set.ANTHROPIC_AUTH_TOKEN = key; unset.push('ANTHROPIC_API_KEY');
      if (m !== 'auto') set.ANTHROPIC_MODEL = m;
      return { bin: 'claude', args, env: { set, unset }, note: 'Claude Code on the /anthropic route: your Anthropic keys first, then the rest of the fallback chain, translated.' };
    case 'codex':
      return { bin: 'codex', env: { set, unset },
        args: ['-c', `model_providers.infinitykeys={ name=${tomlStr('InfinityKeys')}, base_url=${tomlStr(v1)}, env_key=${tomlStr(KEY_ENV)}, wire_api=${tomlStr('responses')} }`,
          '-c', `model_provider=${tomlStr('infinitykeys')}`, '-m', m, ...args],
        note: 'Codex speaks the Responses API; the gateway translates it for every chat key in the fallback chain.' };
    case 'gemini':
      // Gemini CLI sends the key in GEMINI_API_KEY to the address in GOOGLE_GEMINI_BASE_URL, when its saved sign-in is
      // the Gemini API key (see geminiSignIn). The Google sign-in and Vertex switches would win, and so would a
      // GOOGLE_API_KEY (Gemini CLI prefers it to GEMINI_API_KEY): all are cleared for this launch.
      set.GOOGLE_GEMINI_BASE_URL = `${baseUrl}/gemini`; set.GEMINI_API_KEY = key; unset.push('GOOGLE_API_KEY', 'GOOGLE_GENAI_USE_GCA', 'GOOGLE_GENAI_USE_VERTEXAI');
      return { bin: 'gemini', env: { set, unset }, args: m !== 'auto' ? ['-m', m, ...args] : args,
        note: 'Gemini CLI on the /gemini route: Google keys get its requests as sent, every other chain key translated.' };
    case 'opencode': {
      set.OPENCODE_CONFIG_CONTENT = JSON.stringify(opencodeProvider(v1, `{env:${KEY_ENV}}`, m, true));
      // OpenCode 2 normally attaches to a shared background service that wouldn't see this launch's settings.
      const sub = args[0] && !args[0].startsWith('-') && ['run', 'mini', 'models', 'acp'].includes(args[0]);
      return { bin: 'opencode', env: { set, unset }, args: sub ? [args[0], '--standalone', ...args.slice(1)] : ['--standalone', ...args],
        note: `OpenCode with the infinitykeys/${m} model, on a private server for this launch.` };
    }
    case 'hermes':
      // Hermes 1.0 binds OPENAI_API_KEY to the matching OPENAI_BASE_URL.
      // https://github.com/NousResearch/hermes-agent/blob/v1.0.0/hermes_cli/runtime_provider.py
      set.OPENAI_BASE_URL = v1; set.OPENAI_API_KEY = key;
      return { bin: 'hermes', env: { set, unset }, args: ['chat', '--provider', 'custom', '--base-url', v1, '-m', m, ...args],
        note: 'Hermes receives the matching endpoint and API key through its launch environment.' };
    case 'dsh':
      set.DEEPSEEK_BASE_URL = `${baseUrl}/deepseek`; set.DEEPSEEK_API_KEY = key;
      return { bin: 'dsh', args, env: { set, unset },
        note: 'DeepSeek Harness selects its own model; the /deepseek route handles native DeepSeek keys and translates eligible fallbacks.' };
    case 'aider':
      set.OPENAI_API_BASE = v1; set.OPENAI_API_KEY = key;
      return { bin: 'aider', env: { set, unset }, args: ['--model', `openai/${m}`, ...args], note: '' };
    case 'qwen':
      set.OPENAI_BASE_URL = v1; set.OPENAI_API_KEY = key; set.OPENAI_MODEL = m;
      return { bin: 'qwen', env: { set, unset }, args, note: 'Qwen Code on its OpenAI-compatible mode. Pick "OpenAI" if it asks how to sign in.' };
    case 'goose':
      set.GOOSE_PROVIDER = 'openai'; set.GOOSE_MODEL = m; set.OPENAI_HOST = baseUrl; set.OPENAI_API_KEY = key;
      return { bin: 'goose', env: { set, unset }, args: args.length ? args : ['session'], note: '' };
    default:
      // Any other program: the common OpenAI and Anthropic variables.
      Object.assign(set, { OPENAI_BASE_URL: v1, OPENAI_API_BASE: v1, OPENAI_API_KEY: key, ANTHROPIC_BASE_URL: `${baseUrl}/anthropic`, ANTHROPIC_AUTH_TOKEN: key });
      unset.push('ANTHROPIC_API_KEY');
      return { bin: args[0], args: args.slice(1), env: { set, unset }, note: '' };
  }
}

/**
 * Gemini CLI only uses a custom address when its saved sign-in is the Gemini API key. With no saved choice it treats
 * the address as a "gateway" sign-in that its own start-up check rejects (Gemini CLI 0.72: "Invalid auth method
 * selected"); with the Google sign-in saved it ignores the address and talks to Google directly. null when ready,
 * otherwise what to do.
 */
export function geminiSignIn(env = process.env) {
  let cur = {};
  try { cur = readJsonFile(configPath('gemini', env), 'gemini'); } catch { return null; }   // unreadable: let Gemini CLI say
  if (cur?.security?.auth?.selectedType === 'gemini-api-key') return null;
  const now = cur?.security?.auth?.selectedType;
  return `Gemini CLI uses a custom address only when it signs in with a Gemini API key${now ? ` (it is set to "${now}")` : ''}. Set that once with: infinitykeys configure gemini  (or in Gemini CLI: /auth, then "Use Gemini API key").`;
}

/** The child's environment: the current one plus the plan's settings. */
export function launchEnv(plan, base = process.env) {
  const env = { ...base, ...plan.env.set };
  for (const k of plan.env.unset) delete env[k];
  return env;
}

/** The plan as one line to show, with the key masked. */
export function describePlan(plan, key, mask) {
  const hide = (s) => (key ? String(s).split(key).join(mask) : String(s));
  const q = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  const env = [...plan.env.unset.map(k => `-u ${k}`), ...Object.entries(plan.env.set).map(([k, v]) => `${k}=${q(hide(v))}`)];
  return `${env.join(' ')} ${[plan.bin, ...plan.args].map(a => q(hide(a))).join(' ')}`;
}

function opencodeProvider(v1, apiKey, model, setDefault) {
  return { $schema: 'https://opencode.ai/config.json',
    provider: { infinitykeys: { npm: '@ai-sdk/openai-compatible', name: 'InfinityKeys', options: { baseURL: v1, apiKey },
      models: { [model]: { name: `InfinityKeys ${model}` } } } },
    ...(setDefault ? { model: `infinitykeys/${model}` } : {}) };
}

// ---- configure ----

const MARK = '# Written by InfinityKeys';

/** The file `configure <tool>` writes. env is for tests (CODEX_HOME, CLAUDE_CONFIG_DIR, XDG_CONFIG_HOME, HOME). */
export function configPath(tool, env = process.env) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  if (tool === 'claude') return path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
  if (tool === 'codex') return path.join(env.CODEX_HOME || path.join(home, '.codex'), 'infinitykeys.config.toml');
  if (tool === 'opencode') return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode', 'opencode.json');
  if (tool === 'gemini') return path.join(env.GEMINI_CLI_HOME || home, '.gemini', 'settings.json');
  if (tool === 'hermes') return path.join(env.HERMES_HOME || path.join(home, '.hermes'), 'config.yaml');
  if (tool === 'dsh') return path.join(env.DSH_HOME || path.join(home, '.dsh'), '.env');
  return null;
}

function readJsonFile(file, tool) {
  if (!fs.existsSync(file)) return {};
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) return {};
  try { const v = JSON.parse(text); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  throw new Error(`${file} isn't plain JSON (comments or a syntax error?), so it was left alone. Add the settings by hand: infinitykeys configure ${tool} --print`);
}

/**
 * What `configure` would write: { file, content } (content is the whole new file, or null to delete it), plus
 * how to use it. remove: undo our part only. setDefault (OpenCode): also make infinitykeys/<model> the default model.
 */
export function configChange(tool, { baseUrl, key, model = 'auto', remove = false, setDefault = false, env = process.env }) {
  const file = configPath(tool, env);
  if (!file) throw new Error(`configure supports ${Object.keys(TOOLS).filter(t => TOOLS[t].configure).join(', ')}. For ${TOOLS[tool]?.name || tool}, use: infinitykeys run ${tool}`);
  const v1 = `${baseUrl}/v1`; const m = model || 'auto';
  if (tool === 'codex') {
    // A separate profile file, layered on the normal config with `codex -p infinitykeys`: config.toml is never touched.
    const exists = fs.existsSync(file);
    if (exists && !fs.readFileSync(file, 'utf8').startsWith(MARK)) throw new Error(`${file} wasn't written by InfinityKeys, so it was left alone.`);
    if (remove) return { file, content: exists ? null : undefined, use: 'Removed the infinitykeys Codex profile.' };
    const q = (s) => JSON.stringify(String(s));
    return { file, use: 'codex -p infinitykeys', content: [
      `${MARK} (infinitykeys configure codex). Use it with: codex -p infinitykeys`,
      `model = ${q(m)}`, 'model_provider = "infinitykeys"', '',
      '[model_providers.infinitykeys]', 'name = "InfinityKeys"', `base_url = ${q(v1)}`,
      `experimental_bearer_token = ${q(key)}`, 'wire_api = "responses"', ''].join('\n') };
  }
  if (tool === 'hermes') return hermesChange(file, { v1, key, m, remove, setDefault });
  if (tool === 'dsh') return dshChange(file, { baseUrl, key, remove });
  const cur = readJsonFile(file, tool);
  if (tool === 'gemini') {
    // Only the sign-in choice: the address and key stay in the environment of each `infinitykeys run gemini`.
    const next = { ...cur, security: { ...(cur.security || {}), auth: { ...(cur.security?.auth || {}) } } };
    if (remove) {
      if (next.security.auth.selectedType === 'gemini-api-key') delete next.security.auth.selectedType;
      if (!Object.keys(next.security.auth).length) delete next.security.auth;
      if (!Object.keys(next.security).length) delete next.security;
      return { file, content: JSON.stringify(next, null, 2) + '\n', use: 'Gemini CLI will ask how to sign in next time it starts.' };
    }
    next.security.auth.selectedType = 'gemini-api-key';
    return { file, content: JSON.stringify(next, null, 2) + '\n',
      use: 'infinitykeys run gemini  (Gemini CLI now signs in with an API key; plain `gemini` needs GEMINI_API_KEY set. Undo: infinitykeys configure gemini --remove)' };
  }
  if (tool === 'claude') {
    const next = { ...cur, env: { ...(cur.env || {}) } };
    if (remove) {
      if (String(next.env.ANTHROPIC_BASE_URL || '').startsWith(baseUrl)) { delete next.env.ANTHROPIC_BASE_URL; delete next.env.ANTHROPIC_AUTH_TOKEN; }
      if (!Object.keys(next.env).length) delete next.env;
      return { file, content: JSON.stringify(next, null, 2) + '\n', use: 'Claude Code no longer goes through InfinityKeys (new sessions).' };
    }
    next.env.ANTHROPIC_BASE_URL = `${baseUrl}/anthropic`; next.env.ANTHROPIC_AUTH_TOKEN = key;
    return { file, content: JSON.stringify(next, null, 2) + '\n',
      use: 'claude  (every new Claude Code session now goes through InfinityKeys; the app must be running. Undo: infinitykeys configure claude --remove)' };
  }
  // opencode
  const next = { ...cur, provider: { ...(cur.provider || {}) } };
  if (remove) {
    delete next.provider.infinitykeys;
    if (!Object.keys(next.provider).length) delete next.provider;
    if (String(next.model || '').startsWith('infinitykeys/')) delete next.model;
    return { file, content: JSON.stringify(next, null, 2) + '\n', use: 'Removed the InfinityKeys provider from OpenCode.' };
  }
  const p = opencodeProvider(v1, key, m, setDefault);
  next.$schema ||= p.$schema;
  next.provider.infinitykeys = p.provider.infinitykeys;
  if (setDefault) next.model = p.model;
  return { file, content: JSON.stringify(next, null, 2) + '\n',
    use: setDefault ? 'opencode  (infinitykeys/' + m + ' is the default model)' : `opencode, then pick infinitykeys/${m} in /models (or add --default)` };
}

// Keep the original DSH settings underneath our final dotenv assignments, so --remove restores them.
const DSH_MARK = `${MARK} (DeepSeek Harness)`;
const DSH_END = '# End InfinityKeys (DeepSeek Harness)';
const DSH_BLOCK = /^# Written by InfinityKeys \(DeepSeek Harness\)\r?\n(DEEPSEEK_BASE_URL=[^\r\n]*\r?\nDEEPSEEK_API_KEY=[^\r\n]*\r?\n)# End InfinityKeys \(DeepSeek Harness\)(?:\r?\n|$)/gm;

function dshChange(file, { baseUrl, key, remove }) {
  const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const current = [...prev.matchAll(DSH_BLOCK)];
  const url = `${baseUrl}/deepseek`;
  if (current.length > 1 || (prev.includes(DSH_MARK) && !current.length)) {
    throw new Error('The InfinityKeys block in the DeepSeek Harness config was edited. Review it by hand; nothing was changed.');
  }
  if (remove) {
    if (!current.length || parseEnv(current[0][1]).DEEPSEEK_BASE_URL !== url || parseEnv(prev).DEEPSEEK_BASE_URL !== url) {
      return { file, content: undefined, use: 'No active InfinityKeys block for this gateway.' };
    }
    return { file, content: prev.replace(DSH_BLOCK, ''), preview: '# Remove only the managed InfinityKeys block.',
      use: 'Removed the InfinityKeys block. Any previous DSH settings remain.' };
  }
  if (!/^ik-[\w-]+$/.test(key) || !/^https?:\/\/[^\s#'"]+$/.test(url)) throw new Error('Invalid InfinityKeys endpoint or key for DSH.');
  const eol = prev.includes('\r\n') ? '\r\n' : '\n';
  const rest = prev.replace(DSH_BLOCK, '');
  const block = [DSH_MARK, `DEEPSEEK_BASE_URL=${url}`, `DEEPSEEK_API_KEY=${key}`, DSH_END, ''].join(eol);
  const content = rest + (rest && !rest.endsWith('\n') ? eol : '') + block;
  const merged = parseEnv(content);
  if (merged.DEEPSEEK_BASE_URL !== url || merged.DEEPSEEK_API_KEY !== key) {
    throw new Error('The existing DeepSeek Harness settings prevent a safe merge. Use infinitykeys run dsh instead.');
  }
  return { file, content: content === prev ? undefined : content, preview: block,
    use: 'dsh  (new sessions use InfinityKeys unless your shell overrides the DSH variables; undo with infinitykeys configure dsh --remove)' };
}

// Hermes keeps its settings in YAML with its own rules (secrets go to ~/.hermes/.env and the YAML holds a reference),
// so `configure hermes` runs Hermes's own `hermes config set` / `unset` rather than editing the file.
const HERMES_PROVIDER = 'infinitykeys';
const HERMES_KEY_REF = /\$\{(?:env:)?(HERMES_PROVIDER_INFINITYKEYS_[0-9A-Za-z]+_API_KEY)\}/;

/** A top-level YAML block's indented lines ("model:" -> its body), or ''. Enough for the few keys we look for. */
function yamlBlock(text, name) {
  const m = text.match(new RegExp(`^${name}:[ \\t]*\\r?\\n((?:(?:[ \\t]+[^\\r\\n]*|[ \\t]*)\\r?\\n)*)`, 'm'));
  return m ? m[1] : '';
}
const yamlValue = (block, key) => (block.match(new RegExp(`^[ \\t]+${key}:[ \\t]*["']?([^"'\\r\\n#]*?)["']?[ \\t]*(?:#.*)?$`, 'm')) || [])[1];

function hermesChange(file, { v1, key, m, remove, setDefault }) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const model = yamlBlock(text, 'model');
  const ours = yamlValue(model, 'provider') === HERMES_PROVIDER;
  if (remove) {
    const steps = [];
    const ref = (yamlBlock(text, 'providers').match(HERMES_KEY_REF) || [])[1];
    if (ref) steps.push(['config', 'unset', ref]);   // the key, from ~/.hermes/.env
    if (/^[ \t]+infinitykeys:[ \t]*$/m.test(yamlBlock(text, 'providers'))) steps.push(['config', 'unset', `providers.${HERMES_PROVIDER}`]);
    if (ours) steps.push(['config', 'unset', 'model.provider'], ['config', 'unset', 'model.default']);
    return { file, steps,
      use: ours ? 'Hermes has no main model now: pick one with: hermes model' : 'Removed the InfinityKeys provider from Hermes.' };
  }
  // Hermes 1.0's first-run guard requires a model block, even for a named provider.
  if (!/^model:/m.test(text)) setDefault = true;
  const steps = [
    ['config', 'set', `providers.${HERMES_PROVIDER}.name`, 'InfinityKeys'],
    ['config', 'set', `providers.${HERMES_PROVIDER}.base_url`, v1],
    ['config', 'set', `providers.${HERMES_PROVIDER}.model`, m],
    ['config', 'set', `providers.${HERMES_PROVIDER}.api_key`, '${HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY}']];
  // --default makes InfinityKeys Hermes's main model; when it already is, the model follows --model.
  if (setDefault) steps.push(['config', 'set', 'model.provider', HERMES_PROVIDER]);
  if (setDefault || ours) steps.push(['config', 'set', 'model.default', m]);
  return { file, steps, privateEnv: { name: 'HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY', value: key },
    use: setDefault || ours ? `hermes  (InfinityKeys is Hermes's main model, ${m}. Undo: infinitykeys configure hermes --remove)`
      : `hermes chat --provider ${HERMES_PROVIDER} -m ${m}  (or add --default to make it Hermes's main model)` };
}

/**
 * Run a Hermes change's steps with `run(args)` -> { status, stdout, stderr, error } (spawnSync's shape). Refuses inside
 * a git work tree like applyConfigChange, and backs up config.yaml first (the key itself goes to Hermes's .env).
 * Stops at the first failing step. Returns { file, backup, output: [text], unchanged }.
 */
export function applyHermesSteps(change, { gitWorkTreeOf, run, now = new Date() }) {
  const { file, steps } = change;
  if (!steps.length) return { file, backup: null, output: [], unchanged: true };
  const adding = steps.some(a => a[1] === 'set');
  const repo = adding && gitWorkTreeOf(path.dirname(file));
  if (repo) throw new Error(`${path.dirname(file)} is inside the git work tree ${repo}; the key could end up in a commit, so nothing was written.`);
  let backup = null;
  if (fs.existsSync(file)) {
    backup = `${file}.infinitykeys-backup-${now.toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(file, backup);
    try { fs.chmodSync(backup, 0o600); } catch {}
  }
  let restoreEnv = null;
  if (change.privateEnv) {
    const envFile = path.join(path.dirname(file), '.env');
    if (fs.existsSync(envFile) && fs.lstatSync(envFile).isSymbolicLink()) throw new Error('Refusing to write through a symlinked Hermes credential file.');
    fs.mkdirSync(path.dirname(envFile), { recursive: true, mode: 0o700 });
    const existed = fs.existsSync(envFile);
    const previous = existed ? fs.readFileSync(envFile, 'utf8') : '';
    if (previous) { const saved = `${envFile}.infinitykeys-backup-${now.toISOString().replace(/[:.]/g, '-')}`; fs.copyFileSync(envFile, saved); fs.chmodSync(saved, 0o600); }
    const name = change.privateEnv.name;
    if (!/^[A-Z0-9_]+$/.test(name) || /[\r\n]/.test(change.privateEnv.value)) throw new Error('Invalid Hermes credential.');
    const eol = previous.includes('\r\n') ? '\r\n' : '\n';
    const matcher = new RegExp('^\\s*(?:export\\s+)?' + name + '\\s*=');
    const rest = previous.split(/\r?\n/).filter(line => !matcher.test(line)).join(eol);
    const temp = envFile + '.ik-' + crypto.randomBytes(8).toString('hex');
    fs.writeFileSync(temp, rest + (rest.endsWith(eol) || !rest ? '' : eol) + name + '=' + change.privateEnv.value + eol, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, envFile);
    restoreEnv = () => {
      const failed = envFile + '.failed-' + crypto.randomBytes(8).toString('hex');
      fs.renameSync(envFile, failed);
      if (existed) fs.writeFileSync(envFile, previous, { mode: 0o600, flag: 'wx' });
    };
  }
  const output = [];
  try { for (const args of steps) {
    const r = run(args);
    if (r.error) throw new Error(r.error.code === 'ENOENT' ? 'Hermes Agent isn\'t installed, or "hermes" isn\'t on your PATH.' : `Couldn't start hermes: ${r.error.message}`);
    const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
    if (text) output.push(text);
    if (r.status !== 0) throw Object.assign(new Error(`"hermes ${args.slice(0, 3).join(' ')}" failed${r.status == null ? '' : ` (exit ${r.status})`}; the steps after it were not run.${backup ? ` config.yaml before the change: ${backup}` : ''}`), { output });
  }
  } catch (error) {
    restoreEnv?.();
    if (backup) fs.copyFileSync(backup, file);
    else if (change.privateEnv && fs.existsSync(file)) fs.renameSync(file, file + '.failed-' + crypto.randomBytes(8).toString('hex'));
    throw error;
  }
  return { file, backup, output, unchanged: false };
}

/**
 * Write a configChange: refuses inside a git work tree (the file would hold the key), backs up the old file next to
 * it, and writes the new one private to the user. Returns { file, backup, removed }.
 */
export function applyConfigChange(change, { gitWorkTreeOf, writePrivate, now = new Date() }) {
  const { file, content } = change;
  if (content === undefined) return { file, backup: null, removed: false, unchanged: true };
  const repo = gitWorkTreeOf(path.dirname(file));
  if (repo && content !== null) throw new Error(`${file} is inside the git work tree ${repo}; the key could end up in a commit, so nothing was written.`);
  let backup = null;
  if (fs.existsSync(file)) {
    backup = `${file}.infinitykeys-backup-${now.toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(file, backup);
    try { fs.chmodSync(backup, 0o600); } catch {}
  }
  if (content === null) { fs.rmSync(file, { force: true }); return { file, backup, removed: true }; }
  writePrivate(file, content);
  return { file, backup, removed: false };
}
