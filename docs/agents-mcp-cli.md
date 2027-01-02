# Agents, MCP, and CLI

[← InfinityKeys](../README.md) · [All guides](index.md)

### DeepSeek Harness (DSH)

With DSH installed and the InfinityKeys gateway running, use `infinitykeys run dsh` for one launch (pass native DSH flags after `--`, for example `infinitykeys run dsh -- --profile headless "Reply hello"`), or `infinitykeys configure dsh` to save the setup in DSH's home `.env` (`~/.dsh/.env` by default). The saved file and its backup are private on POSIX systems; do not commit or share them. Use `infinitykeys configure dsh --remove` to remove the active InfinityKeys block. Shell environment variables and a project-specific key can take precedence over the file. Use `infinitykeys run dsh` to set both values for a launch.

Manual configuration uses `DEEPSEEK_BASE_URL=http://127.0.0.1:8790/deepseek` and the InfinityKeys key as `DEEPSEEK_API_KEY`. DSH selects its own model. DeepSeek vault keys can handle DSH's Messages requests natively; other compatible fallback routes translate to chat completions. Uploaded files are not stored by the gateway. DSH may retry with inline images, which still require a model that supports images. This connection uses provider API credentials stored in InfinityKeys, not ChatGPT or Claude subscription entitlements. Translated streaming responses preserve UTF-8 and parallel tool arguments. Incomplete tool batches fail before any of their tool calls reach DSH. If a client explicitly sends `ik:free` as its model, this route excludes native DeepSeek and configured paid models; it cannot guarantee a zero bill under a provider account's own billing or BYOK rules. The normal DSH-selected model is not automatically changed to `ik:free`.

### Free-model testing with Hermes or DSH

Hermes Agent can use your InfinityKeys gateway as a custom endpoint. To make a no-spend test, use a separate InfinityKeys profile with only an OpenRouter key configured for the explicit model `openrouter/free` (or a currently listed model ID ending in `:free`). OpenRouter still requires an API key and applies rate limits. If Ollama is installed, a model already running locally can be your second route without a hosted API charge. Leave all paid models out of the test profile and use a scoped InfinityKeys key for the client. If that key has a model allowlist, DSH's selected model name and the actual routed model must both be allowed; keep the provider limit set to your free test routes. If the free routes are unavailable, let the request fail rather than falling back to paid inference. Do not use `openrouter/auto` for a free-only test.

### Agent setup from the terminal

Start a coding agent on the universal key with one command. The app (or `infinitykeys gateway`) must be running.

```bash
node src/cli/infinitykeys.js run codex                 # Codex CLI, this launch only
node src/cli/infinitykeys.js run claude -- -p "hi"     # anything after -- goes to the tool
node src/cli/infinitykeys.js run opencode --model ik:fast
node src/cli/infinitykeys.js run gemini                # Gemini CLI on the /gemini route (after configure gemini, once)
node src/cli/infinitykeys.js run -- python my_app.py   # any program: sets the usual OpenAI and Anthropic variables
```

`run` works with `claude`, `codex`, `gemini`, `opencode`, `hermes`, `dsh`, `aider`, `qwen` and `goose`. Nothing is saved: the gateway address and key are set for that launch only, in environment variables, so the key stays off the command line. Hermes is the exception: it only accepts the key as a launch flag, so other accounts on the same computer could see it in the process list while Hermes runs.

`configure` writes the tool's own config file instead, so the plain command uses InfinityKeys from then on:

```bash
node src/cli/infinitykeys.js configure codex      # writes ~/.codex/infinitykeys.config.toml; then: codex -p infinitykeys
node src/cli/infinitykeys.js configure opencode   # adds an "infinitykeys" provider to opencode.json (--default makes it the default model)
node src/cli/infinitykeys.js configure claude     # sets ANTHROPIC_BASE_URL and ANTHROPIC_AUTH_TOKEN in ~/.claude/settings.json
node src/cli/infinitykeys.js configure gemini     # sets Gemini CLI's sign-in to the API key (no key is written); then: run gemini
node src/cli/infinitykeys.js configure hermes     # adds an "infinitykeys" provider to Hermes (--default makes it the main model); then: hermes chat --provider infinitykeys
node src/cli/infinitykeys.js configure claude --remove   # undo
```

`configure` backs up the old file next to it, keeps everything else in it, writes the new file readable only by you, and refuses to write inside a git repository. `--print` shows what it would write, with the key masked.

Hermes is set up through its own `hermes config set` commands rather than by editing `config.yaml`, so Hermes's rules apply: the key is saved to `~/.hermes/.env` and `config.yaml` keeps only a reference to it. The key is passed to that one short `hermes config set` command, so it is in the process list for about a second. `configure hermes --remove` takes out the provider, the key in `.env`, and the main-model setting if it pointed at InfinityKeys.

**Codex and the Responses API.** Codex now only speaks the OpenAI Responses API (`/v1/responses`), which hardly any provider but OpenAI serves. The gateway sends those requests to OpenAI keys as they are and translates them to Chat Completions for every other key in the fallback chain: text, images, function and freeform tools, and streaming. Tools a chat provider can't run (web search, sub-agent tool groups) are left out, and a request that continues a stored response (`previous_response_id`) can only go to OpenAI.

## MCP server

The MCP server is a separate process and can run when the desktop window is closed. Operations that require an app approval still need the app running:

```bash
claude mcp add infinitykeys --scope user -- node /path/to/InfinityKeys/src/mcp/server.js
# Or target a specific profile:
claude mcp add infinitykeys-work --scope user -- node /path/to/InfinityKeys/src/mcp/server.js --profile Work
```

OpenClaw users can add the generated entry from **InfinityKeys → Agent Workspace → Tools & Permissions** under `mcp.servers` in `~/.openclaw/openclaw.json`. The generated entry uses this installation's local MCP command and environment, so each OpenClaw user should copy the snippet from their own InfinityKeys install.

This server is for agents on the same computer. For one on another service, such as Composio, see [Remote connections](remote-connections.md).

`get_secret` and vault writes default to **ask** mode (a 60-second Allow / Deny prompt in the desktop app).

<details>
<summary><b>Common MCP tools</b> — use <code>tools/list</code> for the full catalog</summary>

<br />

- **Keys:** `list_keys`, `key_register`, `add_key`, `check_key`, `check_all_keys`, `import_keys_from_text`, `get_secret`, `list_cloud_credentials`, `get_cloud_credential`, plus `import_keys_from_file` (opt-in via `INFINITYKEYS_MCP_FILE_IMPORT=1`)
- **Universal key & routing:** `get_universal_endpoint`, `get_fallback_chain`, `set_fallback_chain`, `get_model_routes`, `set_model_routes`
- **Health & activity:** `health_report`, `gateway_activity`, `gateway_doctor` (local check, aggregate counts, no provider request), `list_free_providers`
- **Usage & cache:** `usage_summary`, `cache_stats`, `configure_cache`
- **Unique keys:** `list_scoped_keys`, `create_scoped_key`, `revoke_scoped_key`
- **Leaks, rotation & audit:** `scan_for_leaks`, `import_leaked_key`, `key_reminders`, `set_key_rotation`, `search_audit`

</details>

## CLI

```bash
node src/cli/infinitykeys.js check                              # Health-check every key
node src/cli/infinitykeys.js health                             # JSON health report
node src/cli/infinitykeys.js usage month                        # Token & spend summary (today | month | all)
node src/cli/infinitykeys.js scan --git                         # Leak scan across default folders + git history
node src/cli/infinitykeys.js reminders                          # Keys due to expire or rotate
node src/cli/infinitykeys.js monitor                            # Run Agent Monitor once
node src/cli/infinitykeys.js precommit                          # Scan staged git changes for keys
node src/cli/infinitykeys.js mcp-config                         # Print MCP setup snippets
node src/cli/infinitykeys.js profiles                           # List profiles
node src/cli/infinitykeys.js list                               # K-number, health, lifecycle & purpose
node src/cli/infinitykeys.js register ~/Documents/register.md   # Metadata-only key register (mode 600)
node src/cli/infinitykeys.js env ~/secure/ik.env                # Export active keys as NAME=value (mode 600)
node src/cli/infinitykeys.js run codex                          # Start a coding agent on the universal key (see Agent setup)
node src/cli/infinitykeys.js configure opencode                 # Write a coding agent's config for the universal key
```
