# Agent engine interface, version 1

[← InfinityKeys](../README.md) · [Agent Workspace](agent-workspace.md)

An engine ("harness") turns a message into model requests, tool requests and an answer. InfinityKeys keeps the keys, model choice, spending limits, tools, permissions and history, so changing the engine changes none of them.

## Add an engine without changing InfinityKeys

The engine must speak the [Agent Client Protocol](https://agentclientprotocol.com) (ACP), version 1, over standard input and output. Put `infinitykeys-harness.json` in its folder, then choose **Agent Workspace → Advanced → Add engine**.

```json
{
  "apiVersion": 1,
  "id": "my-engine",
  "name": "My Engine",
  "version": "1.0.0",
  "protocol": "acp",
  "command": ["node", "agent.mjs"],
  "env": { "OPENAI_BASE_URL": "${gateway}/v1", "OPENAI_API_KEY": "${key}", "MY_ENGINE_HOME": "${home}" }
}
```

| Field | Rule |
|---|---|
| `apiVersion` | `1`. Any other value is refused |
| `id` | Lowercase letters, digits and hyphens, 40 characters at most |
| `command` | A list. `node` means the Node.js on this computer; anything else is a program inside the folder |
| `env` | May use `${gateway}`, `${key}` and `${home}`. It can't set `PATH`, `HOME`, `TMPDIR` or names starting with `NODE_`, `ELECTRON_`, `DYLD_`, `LD_` or `INFINITYKEYS_` |

### What the engine gets

- A temporary home folder. It is new at every start.
- The local gateway address and a key that works only there, only during a turn. The key is replaced at every start.
- One MCP server over HTTP with InfinityKeys' tools, if it reports `mcpCapabilities.http`. Each use goes through the owner's permissions.

### What it can't do

On macOS, Seatbelt enforces these limits:

- Read the home folder, the vault or other profiles, or reach the Keychain.
- Write outside its temporary folder.
- Start another program.
- Connect to anything except the gateway and the tool server.

The model name it sends is ignored, because the gateway uses the owner's pick. Its own permission requests are declined, because permission questions belong to InfinityKeys. On Windows and Linux these limits can't all be enforced, so separate engines don't run there.

### ACP calls used

`initialize`, `session/new`, `session/prompt`, `session/cancel` and `session/update` (`agent_message_chunk`). An engine that ignores a cancel is ended after 2.5 seconds. InfinityKeys streams the answer from its own gateway, so the engine doesn't need to.

## Built-in adapters

Adapters that ship with InfinityKeys live in `src/agent-workspace/adapters/`. The contract is at the top of `src/agent-workspace/harness.js`:

- `check(ctx)` reports `ready`, `missing` or `unsupported`, with no side effects.
- `start(ctx)` returns a session.
- `session.prompt({ history, text, images, system, emit, signal })` returns `{ text, stopped }`.
- `session.stop()` ends it.
- Failures throw `HarnessError(code, message)`.

`capabilities` tells InfinityKeys whether the engine streams, uses tools and accepts pictures. Usage, speed and the answering model are always measured at the gateway.

`chatgpt-plan.js` is the exception. It answers when the owner picks a model from [their ChatGPT plan](agent-workspace.md#your-chatgpt-plan), whichever engine is set. It talks to OpenAI directly instead of the gateway, reports its own token counts and has no price. Other engines can't use it and never receive the sign-in.

## DeepSeek Harness

DeepSeek Harness (DSH) is an optional, experimental engine. InfinityKeys finds your own install and never changes it or reads `~/.dsh`.

- **Not bundled.** The MIT licence allows it, but the install is about 1.3 GB and its makers call it a preview. It also needs a separate Node.js.
- **Tested version:** 0.2.2-rc.5. Others are shown as untested.
- **ACP, not its TypeScript SDK.** ACP lets InfinityKeys supply the tools for each session, and the same adapter works for other engines.
- **Switched off:** its own shell, file, web, subagent and plugin tools, telemetry, DeepSeek account and session titles. The sandbox and the gateway still apply if a newer version renames one.

## Tests

`node --test test/workspace-harness.test.js test/agent-workspace.test.js` runs a stand-in engine from `test/fixtures/fake-harness` through the same path. The DSH test is skipped where DSH isn't installed.
