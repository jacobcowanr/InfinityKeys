# Getting started

[← InfinityKeys](../README.md) · [All guides](index.md)

## At a glance

| If you want to… | InfinityKeys can… |
|---|---|
| **Stop swapping API keys mid-session** | Route OpenCode, Hermes Agent, Claude Code, Codex CLI, Gemini CLI or compatible SDKs through one local endpoint. Try the next compatible provider or an installed Ollama model when a route fails, if your chain includes one. |
| **Give an agent its own limits** | Issue a revocable, scoped key with provider/model limits, an expiry, and a budget. Choose when agents can request raw secrets through MCP and inspect the audit trail. |
| **Find out what’s breaking or costing money** | Check key health, see which provider answered, inspect latency and estimated spend, cap usage, and use named model combos or context-fit routing. |
| **Use your own hardware** | Find installed Ollama models, caption images with a local vision model, and explicitly run local text pipelines or fusion. Preview public free-model listings without enabling a route. |
| **Keep keys in order** | Import keys, find providers A–Z, store vault-only credentials, track rotation, scan for leaks, split work into profiles, and make encrypted backups. |
| **Reach your keys away from your desk** | Use your running desktop gateway’s **Tailscale phone dashboard**. The vault stays on your computer. |

## Quick start

1. Install InfinityKeys and start the desktop gateway. Leave it bound to `127.0.0.1:8790` for local testing.
2. In **Vault → Add key**, add a chat-capable provider key and enable it in the fallback chain. Add a second route to try failover. A hosted provider may bill requests; use a local Ollama model if you want to avoid hosted inference.
3. Open **Universal Key → Connect your first client**. Choose Hermes, OpenCode, or another OpenAI-compatible client. Copy the displayed local URL, Universal Key, and model `auto` into the client. **Test local connection** verifies the app’s key against the local gateway without sending a prompt. Never paste a real key into an issue, screenshot, or shared shell history.
4. Send a short prompt from the client to verify that it can reach a provider. Open gateway activity to see the responding provider and number of attempts. The [Quick Start](https://infinitykeys.app/quick-start) has copy-ready **PowerShell** and **macOS/Linux** examples.

[Set up OpenCode](https://infinitykeys.app/how-it-works#try) · [See client endpoints and a real Hermes demo](gateway-and-routing.md#universal-key--gateway) · [Start with local Ollama](local-ai-and-media.md#local-models-ollama)

## How it works

Agents talk to one local gateway (`127.0.0.1:8790`) using a single `ik-…` key. The gateway injects the real provider key from your encrypted vault. The vault’s data key is stored in the **macOS Keychain**, protected by **Windows DPAPI** for your Windows account, or stored in an **owner-only key file on Linux**. An optional vault passphrase adds protection at rest.

<p align="center">
  <img src="diagrams/architecture.svg" alt="Architecture: agents connect to a local gateway, which reads the encrypted vault and forwards requests to AI providers" width="100%" />
</p>

When a key runs out of credits or gets rate-limited, the gateway retries the next healthy key in your fallback chain **within the same request**. A compatible, healthy fallback must be configured; a response already streamed to the client cannot always be retried safely.

<p align="center">
  <img src="diagrams/failover.svg" alt="Failover: a request fails over from key 1 to key 2 to key 3 and returns 200 OK" width="100%" />
</p>

Agents using the gateway do not need raw provider keys, and MCP `get_secret` requests follow the configured approval policy ([SECURITY.md](../SECURITY.md)).

<p align="center">
  <img src="diagrams/security-layers.svg" alt="Security layers from agent keys down to the keystore" width="78%" />
</p>
