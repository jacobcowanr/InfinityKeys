<p align="center">
  <a href="https://infinitykeys.app"><img src="docs/assets/readme/banner.webp" alt="InfinityKeys: one key for all your AI tools. An encrypted key vault and AI gateway that run on your own computer." width="100%"></a>
</p>

<p align="center">
  <a href="https://github.com/jacobcowanr/InfinityKeys/releases/latest"><img src="https://img.shields.io/github/v/release/jacobcowanr/InfinityKeys?style=flat-square&label=release&labelColor=17163a&color=4f5be6" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6d3be0?style=flat-square&labelColor=17163a" alt="MIT license"></a>
  <a href="https://discord.gg/4MSMJr9qT3"><img src="https://img.shields.io/badge/Discord-join-5865f2?style=flat-square&labelColor=17163a&logo=discord&logoColor=white" alt="Join the Discord"></a>
</p>

<p align="center">
  <a href="https://infinitykeys.app"><b>Website</b></a> &nbsp;·&nbsp;
  <a href="docs/getting-started.md#quick-start"><b>Quick start</b></a> &nbsp;·&nbsp;
  <a href="docs/index.md"><b>Guides</b></a> &nbsp;·&nbsp;
  <a href="CHANGELOG.md"><b>Changelog</b></a>
</p>

InfinityKeys keeps your AI provider keys in an encrypted vault and gives your tools one local key to use instead. If a provider fails, the gateway tries the next one you've set up. It's free and open source for macOS, Windows and Linux.

<a name="screenshots"></a>

<p align="center">
  <img src="docs/assets/readme/vault.webp" alt="The InfinityKeys vault: a list of saved keys with their health, and the details of one key beside it. The keys shown are fake." width="100%">
</p>

## Download

<p align="center">
  <a href="https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-arm64.dmg"><img src="docs/assets/readme/download-macos.webp" alt="Download for macOS: Apple silicon DMG" width="32%"></a>
  <a href="https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys.Setup.3.14.0.exe"><img src="docs/assets/readme/download-windows.webp" alt="Download for Windows: x64 and Arm64 installer" width="32%"></a>
  <a href="https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0.AppImage"><img src="docs/assets/readme/download-linux.webp" alt="Download for Linux: x64 AppImage" width="32%"></a>
</p>

These builds are version 3.14.0 and are unsigned. Compare your file with the [SHA-256 checksums](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/SHA256SUMS.txt), then follow the [first-launch notes](https://infinitykeys.app/download).

<details>
<summary><b>All downloads</b>: Microsoft Store, ZIP, DEB, Arm64 and Arch</summary>
<br>

| Platform | Apple silicon / Arm64 | x64 |
|---|---|---|
| **macOS** | [DMG](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-arm64.dmg) · [ZIP](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-arm64-mac.zip) | Not available |
| **Windows** | [Installer](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys.Setup.3.14.0.exe) · [Portable ZIP](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-arm64-win.zip) | [Microsoft Store](https://apps.microsoft.com/detail/9N3FQNF6026R) · [Installer](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys.Setup.3.14.0.exe) · [Portable ZIP](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-win.zip) |
| **Linux** | [AppImage](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0-arm64.AppImage) · [DEB](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/infinitykeys_3.14.0_arm64.deb) | [AppImage](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/InfinityKeys-3.14.0.AppImage) · [DEB](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.14.0/infinitykeys_3.14.0_amd64.deb) |

The Windows installer covers both x64 and Arm64. Microsoft Store updates go through a separate certification process, so they can arrive later.

**Arch Linux and Omarchy:** [build the older 0.3.10 version from source](https://github.com/jacobcowanr/InfinityKeys/blob/e09baa58f075d5f0f8d288bed0711ea04edaabd0/packaging/arch/README.md). There is no published binary.

</details>

<a name="how-it-works"></a><a name="universal-key--gateway"></a>

## How it works

<p align="center">
  <img src="docs/assets/readme/failover.webp" alt="Your agent sends one request to InfinityKeys on your computer. The first provider returns 401 because its key was revoked, so InfinityKeys sends the request to the next provider, which answers." width="100%">
</p>

Failover needs a working backup in your chain, and a reply that has already started streaming can't always be retried. [Read how routing works](docs/gateway-and-routing.md).

<a name="features--architecture-details"></a>

## What you can do

- **Connect your tools with one key.** Use it with Claude Code, Codex CLI, Gemini CLI, OpenCode, Hermes Agent and OpenAI-compatible apps.
- **Limit what each agent can do.** Give an agent its own key with allowed models, a budget and an expiry date, and revoke it at any time.
- **See what broke and what it cost.** Check key health, which provider answered, response times and estimated spend.
- **Use your ChatGPT plan (next release, not in 3.14.0).** Sign in with ChatGPT and chat with its models in Agent Workspace, with no API key. [How it works](docs/agent-workspace.md#your-chatgpt-plan).
- **Run models locally.** Add an installed Ollama model to the same fallback chain.
- **Keep keys tidy.** Import keys, scan for leaks, track rotation and make encrypted backups.

<a name="quick-start"></a><a name="agent-setup-from-the-terminal"></a>

## Quick start

1. Install InfinityKeys and open it. Leave the gateway on `127.0.0.1:8790`.
2. In **Vault → Add key**, add a provider key and enable it in the fallback chain. Add a second one to try failover.
3. In **Universal Key**, copy the local URL and key into your tool, and set the model to `auto`.
4. Send a short prompt, then open **Activity** to see which provider answered.

Your provider may charge for requests. To avoid that, use a local Ollama model.

**Step-by-step setup:** [Claude Code](docs/claude-code-first-reply.md) · [Codex CLI](docs/codex-first-reply.md) · [OpenCode](docs/opencode-first-reply.md) · [Hermes Agent](docs/hermes-first-reply.md)

## See it working

<p align="center">
  <a href="https://youtu.be/XWmflGV7_p8"><img src="docs/assets/readme/tour.webp" alt="Watch the full InfinityKeys 3.14.0 tour on YouTube" width="100%"></a>
</p>

**Failover demo (1:12):** a revoked key fails, the next provider answers, and OpenCode keeps working.

https://github.com/user-attachments/assets/8c8f3964-a2ce-4b0d-bd94-8e690dba1e51

<a name="security-model"></a><a name="mcp-server"></a><a name="cli"></a><a name="local-models-ollama"></a><a name="run-from-source"></a>

## Learn more

| Guide | What it covers |
|---|---|
| [Gateway and routing](docs/gateway-and-routing.md) | Endpoints, models, fallbacks, budgets and remote access |
| [Agents, MCP and CLI](docs/agents-mcp-cli.md) | Connecting clients, MCP tools and the command line |
| [Local AI and media](docs/local-ai-and-media.md) | Ollama, speech, transcription and images |
| [Vault and security](docs/vault-and-security.md) | Encryption, key limits, backups and the threat model |
| [Platforms and source builds](docs/platforms-and-builds.md) | Platform differences and building from source |

Found a security problem? Follow the [security policy](SECURITY.md). To help out, read the [contributing guide](CONTRIBUTING.md) or ask on [Discord](https://discord.gg/4MSMJr9qT3).

InfinityKeys is released under the [MIT License](LICENSE).
