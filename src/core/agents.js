// Copy-ready setup for the main coding agents. Snippets are built twice: once with the key masked
// (for display in the app) and once with the real key (only ever written to the clipboard by the main process).

export const AGENTS = [
  { id: 'claude-code', name: 'Claude Code', route: 'anthropic', where: 'Shell profile (~/.zshrc), or "env" in ~/.claude/settings.json' },
  { id: 'codex', name: 'Codex CLI', route: 'openai', where: '~/.codex/config.toml, plus the env var in your shell profile' },
  { id: 'gemini-cli', name: 'Gemini CLI', route: 'gemini', where: 'Shell profile (~/.zshrc), or ~/.gemini/.env' },
  { id: 'cursor', name: 'Cursor', route: 'openai', where: 'Cursor → Settings → Models → API Keys' },
  { id: 'dsh', name: 'DeepSeek Harness', route: 'deepseek', where: 'Shell environment or $DSH_HOME/.env (~/.dsh/.env by default)' },
  { id: 'hermes', name: 'Hermes Agent', route: 'openai', where: '~/.hermes/config.yaml (or run `hermes model` and pick a custom endpoint)' },
  { id: 'opencode', name: 'OpenCode', route: 'openai', where: '~/.config/opencode/opencode.json' },
  { id: 'openclaw', name: 'OpenClaw', route: 'openai', where: '~/.openclaw/openclaw.json (merge under models.providers)' },
  { id: 'agy', name: 'Antigravity CLI (agy)', route: 'gemini', where: '~/.gemini/antigravity-cli/settings.json and the current terminal session' },
  { id: 'continue', name: 'Continue', route: 'openai', where: '~/.continue/config.yaml' },
  { id: 'cline', name: 'Cline', route: 'openai', where: 'Cline → Settings → API Provider' },
  { id: 'generic', name: 'Connect any AI agent', route: 'openai', where: 'Environment variables / SDK options' }
];

export function maskKey(k = '') { return k.length > 12 ? `${k.slice(0, 5)}…${k.slice(-4)}` : '••••'; }

/** baseUrl like http://127.0.0.1:8790 (no trailing slash). */
export function agentSnippet(id, { baseUrl, key, model = 'auto', anthropicModel = '' }) {
  const v1 = `${baseUrl}/v1`; const anth = `${baseUrl}/anthropic`;
  switch (id) {
    case 'claude-code': return {
      text: `export ANTHROPIC_BASE_URL=${anth}\nexport ANTHROPIC_AUTH_TOKEN=${key}\n${anthropicModel ? `export ANTHROPIC_MODEL=${anthropicModel}\n` : ''}claude`,
      note: 'Uses the /anthropic route: your Anthropic keys first, then every other key in the fallback chain, translated (so Claude Code also runs on Groq, DeepSeek, OpenRouter, a local model…). Unset ANTHROPIC_API_KEY if it is set, or Claude Code may prefer it. Or from a terminal: infinitykeys run claude.' };
    case 'codex': return {
      text: `# ~/.codex/config.toml\nmodel = "${model}"\nmodel_provider = "infinitykeys"\n\n[model_providers.infinitykeys]\nname = "InfinityKeys"\nbase_url = "${v1}"\nenv_key = "INFINITYKEYS_API_KEY"\nwire_api = "responses"\n\n# shell profile\nexport INFINITYKEYS_API_KEY=${key}`,
      note: 'Codex only speaks the Responses API (wire_api = "chat" is no longer accepted). OpenAI keys get it as-is; the gateway translates it for every other key in the fallback chain. Quicker: infinitykeys run codex (one launch) or infinitykeys configure codex (then codex -p infinitykeys).' };
    case 'gemini-cli': return {
      text: `export GOOGLE_GEMINI_BASE_URL=${baseUrl}/gemini\nexport GEMINI_API_KEY=${key}\nunset GOOGLE_API_KEY\ngemini`,
      note: 'Uses the /gemini route: your Google keys first (sent as they are), then every other key in the fallback chain, translated. Gemini CLI only uses the address when it signs in with a Gemini API key: run /auth and pick it, or infinitykeys configure gemini once. Then from a terminal: infinitykeys run gemini.' };
    case 'agy': return {
      text: `# Merge this setting into ~/.gemini/antigravity-cli/settings.json (keep your other settings):\n# { "modelProvider": "gemini" }\n\n# Then run in your terminal:\nexport GOOGLE_GEMINI_BASE_URL='${baseUrl}/gemini'\nexport GEMINI_API_KEY='${key}'\nunset AGY_ADC_AUTH\nagy`,
      note: 'For Antigravity CLI only, not the desktop app. Set modelProvider to gemini to enable custom endpoints. Use an InfinityKeys key, not a Google API key. If you normally sign in with Google, remove modelProvider to switch back.' };
    case 'cursor': return {
      text: `OpenAI API Key:          ${key}\nOverride OpenAI Base URL: ${v1}\nModel name to add:       ${model}`,
      note: 'Cursor sends custom-endpoint requests from its own servers, so 127.0.0.1 is not reachable from them. Use a network or tunnel URL that Cursor can reach, or use the other agents locally.' };
    case 'dsh': return {
      text: `export DEEPSEEK_BASE_URL=${baseUrl}/deepseek\nexport DEEPSEEK_API_KEY=${key}\ndsh`,
      note: 'Set the InfinityKeys key, not a raw provider API key. Prefer infinitykeys run dsh to avoid pasting a key into shell history. DSH chooses its own model. For a saved CLI configuration: infinitykeys configure dsh.' };
    // Hermes 1.0 resolver and config keys: https://github.com/NousResearch/hermes-agent/blob/v1.0.0/hermes_cli/runtime_provider.py
    case 'hermes': return {
      text: `# Merge into ~/.hermes/.env (private file):\nHERMES_PROVIDER_INFINITYKEYS_IK_API_KEY=${key}\n\n# Merge this named provider into ~/.hermes/config.yaml:\nproviders:\n  infinitykeys:\n    name: InfinityKeys\n    base_url: "${v1}"\n    api_key: "\${HERMES_PROVIDER_INFINITYKEYS_IK_API_KEY}"\n    model: "${model}"\n\n# New profile only: add this if no model block exists. Keep an existing model block.\nmodel:\n  provider: infinitykeys\n  default: "${model}"\n\n# Launch using the named provider:\nhermes chat --provider infinitykeys -m ${model}`,
      note: 'Merge only the infinitykeys provider block and its named credential; keep existing OpenAI variables and model settings. For a new, unconfigured Hermes profile, use infinitykeys configure hermes --default to select its initial model. For Hermes on another machine, enable network access and choose the appropriate address.' };
    case 'opencode': return {
      text: JSON.stringify({ $schema: 'https://opencode.ai/config.json', provider: { infinitykeys: { npm: '@ai-sdk/openai-compatible', name: 'InfinityKeys',
        options: { baseURL: v1, apiKey: key }, models: { [model]: { name: `InfinityKeys ${model}` } } } }, model: `infinitykeys/${model}` }, null, 2),
      note: 'Merge into your existing opencode.json if you have one, or let InfinityKeys do it: infinitykeys configure opencode. For one launch: infinitykeys run opencode.' };
    case 'openclaw': return {
      text: JSON.stringify({ models: { providers: { infinitykeys: {
        baseUrl: v1, api: 'openai-completions', apiKey: key,
        models: [{ id: model, name: `InfinityKeys ${model}`, input: ['text'] }],
      } } } }, null, 2),
      note: `Add only the infinitykeys provider to your existing config; do not replace the file. Select infinitykeys/${model} in OpenClaw to use it. Keep the key out of shared files. Billing follows the providers your InfinityKeys chain actually uses.` };
    case 'aider': return {
      text: `aider --openai-api-base ${v1} --openai-api-key ${key} --model openai/${model}`,
      note: 'The openai/ prefix tells Aider (LiteLLM) to use the OpenAI-compatible endpoint.' };
    case 'continue': return {
      text: `# ~/.continue/config.yaml\nmodels:\n  - name: InfinityKeys\n    provider: openai\n    model: ${model}\n    apiBase: ${v1}\n    apiKey: ${key}\n    roles: [chat, edit, apply]`,
      note: '' };
    case 'cline': return {
      text: `API Provider: OpenAI Compatible\nBase URL:     ${v1}\nAPI Key:      ${key}\nModel ID:     ${model}`,
      note: 'Paste each field into Cline\'s settings.' };
    default: return {
      text: `export OPENAI_BASE_URL=${v1}\nexport OPENAI_API_BASE=${v1}\nexport OPENAI_API_KEY=${key}\n\ncurl ${v1}/chat/completions -H "Authorization: Bearer $OPENAI_API_KEY" -H "Content-Type: application/json" -d '{"model":"${model}","messages":[{"role":"user","content":"hi"}]}'`,
      note: 'Model "auto" uses each chain entry\'s model; ik:fast, ik:cheap, ik:best and ik:free use smart routing. GET /v1/models lists them.' };
  }
}

/** Display list: every snippet with the key masked. */
export function agentSnippets({ baseUrl, key, model, anthropicModel }) {
  const masked = maskKey(key);
  return AGENTS.map(a => ({ ...a, ...agentSnippet(a.id, { baseUrl, key: masked, model, anthropicModel }) }));
}
