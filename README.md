<div align="center">

<img src="docs/assets/logo-3d.jpg" alt="InfinityKeys logo" width="72" />

# InfinityKeys

**One vault. Three universal keys. Keep working when a provider fails.**

InfinityKeys is an **open-source AI gateway and encrypted API key vault** for macOS, Windows, and Linux. Point your coding agent at one `ik-…` key. If your first provider rejects a request, hits a rate limit, or runs out of credits, InfinityKeys can retry with the next compatible route in the same request. Real provider keys stay out of your agent’s config.

[**Download InfinityKeys**](https://infinitykeys.app/download) · [**Watch real failover**](https://infinitykeys.app/how-it-works#walkthrough) · [**Send your first request**](#quick-start)

[![Release](https://img.shields.io/github/v/release/jacobcowanr/InfinityKeys?style=flat-square&color=111827)](https://github.com/jacobcowanr/InfinityKeys/releases/latest)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-2563eb?style=flat-square)](https://infinitykeys.app/download)
[![License](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)](LICENSE)

[AI gateway](https://infinitykeys.app/ai-api-gateway) · [API key vault](https://infinitykeys.app/api-key-vault) · [Local AI](https://infinitykeys.app/local-ai) · [What’s new](https://infinitykeys.app/whats-new) · [Security](https://infinitykeys.app/security) · [Try the browser vault demo](https://infinitykeys.app/vault?demo=1)

</div>

## At a glance

| If you want to… | InfinityKeys can… |
|---|---|
| **Stop swapping API keys mid-session** | Route OpenCode, Hermes Agent, Claude Code, Codex CLI, Gemini CLI or compatible SDKs through one local endpoint. Try the next compatible provider or an installed Ollama model when a route fails, if your chain includes one. |
| **Give an agent its own limits** | Issue a revocable, scoped key with provider/model limits, an expiry, and a budget. Choose when agents can request raw secrets through MCP and inspect the audit trail. |
| **Find out what’s breaking or costing money** | Check key health, see which provider answered, inspect latency and estimated spend, cap usage, and use named model combos or context-fit routing. |
| **Use your own hardware** | Find installed Ollama models, caption images with a local vision model, and explicitly run local text pipelines or fusion. Preview public free-model listings without enabling a route. |
| **Keep keys in order** | Import keys, find providers A–Z, store vault-only credentials, track rotation, scan for leaks, split work into profiles, and make encrypted backups. |
| **Reach your keys away from your desk** | Use your running desktop gateway’s **Tailscale phone dashboard**, or use the **separate**, browser-encrypted [Web Vault](https://infinitykeys.app/vault). It does not automatically sync with the desktop vault. |

### Watch the overview (1:53)

[Watch the InfinityKeys overview on the website](https://infinitykeys.app/#walkthrough).

The [72-second OpenCode recording](https://infinitykeys.app/how-it-works#walkthrough) shows the important part: a revoked Groq key fails, the next provider answers, and OpenCode gets an answer without restarting the request or seeing a provider secret. This is one verified example, not a guarantee that every request has a working fallback.

## Download

This README also describes development features on `main`. For what you can download today, see the published release notes.

Get the **[latest published desktop release](https://github.com/jacobcowanr/InfinityKeys/releases/latest)**. The [download page](https://infinitykeys.app/download) has all package formats, SHA-256 checksums, and first-launch notes.

| Platform | Downloads | Platform-specific features |
|---|---|---|
| **macOS** | Apple Silicon: `.dmg`, `.zip` | Touch ID when available, macOS Keychain, system-voice WAV, Apple Vision image text/labels and video-frame text, and offline English transcription with a separately installed Whisper model |
| **Windows** | x64 and Arm64: Setup `.exe` or portable `.zip` | Windows Hello on Windows 11 for unlock and sensitive approvals; gateway stays active when the window closes to the tray; manual update check; system-voice WAV |
| **Linux** | x64 and Arm64: `.AppImage`, `.deb` | App-passcode lock; the Mac-specific media tools and system-voice speech are not available |
| **Arch Linux / Omarchy** | [Native pacman packages](https://github.com/jacobcowanr/InfinityKeys/releases/tag/omarchy-v0.3.9) for x86_64 and ARM64 | Omarchy theme following and an optional Hyprland screen-sharing rule |

> [!NOTE]
> Current installers are not publisher-signed. Download only from the official [release](https://github.com/jacobcowanr/InfinityKeys/releases/latest), verify the checksum, and follow the platform instructions. Windows can check for updates, but unsigned releases do not install automatically.

[See what’s new in the published release](https://infinitykeys.app/whats-new).

## Quick start

1. Install InfinityKeys and start the desktop gateway. Leave it bound to `127.0.0.1:8790` for local testing.
2. In **Vault → Add key**, add a chat-capable provider key and enable it in the fallback chain. Add a second route to try failover. A hosted provider may bill requests; use a local Ollama model if you want to avoid hosted inference.
3. Open **Universal Key → Connect your first client**. Choose Hermes, OpenCode, or another OpenAI-compatible client. Copy the displayed local URL, Universal Key, and model `auto` into the client. **Test local connection** verifies the app’s key against the local gateway without sending a prompt. Never paste a real key into an issue, screenshot, or shared shell history.
4. Send a short prompt from the client to verify that it can reach a provider. Open gateway activity to see the responding provider and number of attempts. The [Quick Start](https://infinitykeys.app/quick-start) has copy-ready **PowerShell** and **macOS/Linux** examples.

[Set up OpenCode](https://infinitykeys.app/how-it-works#try) · [See client endpoints and a real Hermes demo](#universal-key--gateway) · [Start with local Ollama](#local-models-ollama)

---

## How it works

Agents talk to one local gateway (`127.0.0.1:8790`) using a single `ik-…` key. The gateway injects the real provider key from your encrypted vault. The vault’s data key is stored in the **macOS Keychain**, protected by **Windows DPAPI** for your Windows account, or stored in an **owner-only key file on Linux**. An optional vault passphrase adds protection at rest.

<p align="center">
  <img src="docs/diagrams/architecture.svg" alt="Architecture: agents connect to a local gateway, which reads the encrypted vault and forwards requests to AI providers" width="100%" />
</p>

When a key runs out of credits or gets rate-limited, the gateway retries the next healthy key in your fallback chain **within the same request**. A compatible, healthy fallback must be configured; a response already streamed to the client cannot always be retried safely.

<p align="center">
  <img src="docs/diagrams/failover.svg" alt="Failover: a request fails over from key 1 to key 2 to key 3 and returns 200 OK" width="100%" />
</p>

Agents using the gateway do not need raw provider keys, and MCP `get_secret` requests follow the configured approval policy ([SECURITY.md](SECURITY.md)).

<p align="center">
  <img src="docs/diagrams/security-layers.svg" alt="Security layers from agent keys down to the keystore" width="78%" />
</p>

---

## Screenshots

Real screenshots from a throwaway demo vault using fake keys (`scripts/make-screenshots.sh`):

| | |
|---|---|
| <img src="docs/screenshots/vault.png" alt="Vault"><br>**Vault** — health at a glance, keys to swap, import, paste, lock | <img src="docs/screenshots/universal-key.png" alt="Universal key"><br>**Universal Key** — gateway endpoints and fallback chain |
| <img src="docs/screenshots/connect-agent.png" alt="Agents and MCP"><br>**Agents & MCP** — approval mode and ready-made snippets | <img src="docs/screenshots/free-providers.png" alt="Free providers"><br>**Free Providers** — free-tier signup links and one-click insert |
| <img src="docs/screenshots/agent-review.png" alt="Agent Monitor"><br>**Agent Monitor** — secret-free snapshot reviewed by your chosen agent | <img src="docs/screenshots/appearance.png" alt="Appearance"><br>**Appearance** — 13 themes including Colorblind, Pro Terminal, and Graphite |

<details>
<summary><b>Web Vault screenshots</b> — browser-encrypted vault at infinitykeys.app/vault</summary>

<br />

The separate web vault at **[infinitykeys.app/vault](https://infinitykeys.app/vault)** ([demo](https://infinitykeys.app/vault?demo=1)) encrypts your data in-browser with `PBKDF2-SHA-256` (600,000 iterations) + `AES-256-GCM`. Your passphrase is never sent to the server.

| | |
|---|---|
| <img src="docs/screenshots/web/web-sign-in.png" alt="Web vault sign-in"><br>**Sign in** — email/password or 6-digit email code | <img src="docs/screenshots/web/web-keys.png" alt="Web vault keys"><br>**Keys** — status, reveal, copy, edit, import `.ikexport.json` |
| <img src="docs/screenshots/web/web-keys-audit.png" alt="Web vault keys audit"><br>**Keys Audit** — check keys directly from your browser | <img src="docs/screenshots/web/web-free-providers.png" alt="Web vault free providers"><br>**Free Providers** — free-tier listings, search & insert |
| <img src="docs/screenshots/web/web-universal-key.png" alt="Web vault universal key"><br>**Universal Key** — key, base URLs, and fallback chain | <img src="docs/screenshots/web/web-embed-agent.png" alt="Web vault embed an agent"><br>**Embed an Agent** — snippets and `get_secret` setting |
| <img src="docs/screenshots/web/web-usage.png" alt="Web vault usage"><br>**Usage** — tokens, estimated cost, and caps | <img src="docs/screenshots/web/web-agent-review.png" alt="Web vault agent monitor"><br>**Agent Monitor** — secret-free snapshot and reports |

</details>

<details>
<summary><b>Website screenshots</b> — infinitykeys.app on desktop and mobile</summary>

<br />

| | |
|---|---|
| <a href="https://infinitykeys.app"><img src="docs/screenshots/site/site-home.png" alt="infinitykeys.app home page"></a><br>**[Home](https://infinitykeys.app)** | <a href="https://infinitykeys.app/how-it-works"><img src="docs/screenshots/site/site-how-it-works.png" alt="How it works page"></a><br>**[How it works](https://infinitykeys.app/how-it-works)** |
| <a href="https://infinitykeys.app/features"><img src="docs/screenshots/site/site-features.png" alt="Features page"></a><br>**[Features](https://infinitykeys.app/features)** | <a href="https://infinitykeys.app/tailscale-setup"><img src="docs/screenshots/site/site-tailscale-setup.png" alt="Tailscale setup page"></a><br>**[Tailscale setup](https://infinitykeys.app/tailscale-setup)** |
| <a href="https://infinitykeys.app/security"><img src="docs/screenshots/site/site-security.png" alt="Security page"></a><br>**[Security](https://infinitykeys.app/security)** | |

| | | |
|---|---|---|
| <img src="docs/screenshots/site/phone-home.png" alt="Home on mobile" width="220"><br>**Home** | <img src="docs/screenshots/site/phone-features-diagram.png" alt="Diagrams on mobile" width="220"><br>**Diagrams** | <img src="docs/screenshots/site/phone-menu.png" alt="Menu on mobile" width="220"><br>**Menu** |

</details>

---

## Run from source

To reproduce a published release rather than build the default branch, check out its tag. The example below builds v0.3.13. The release source requires Node.js 24 or newer.

```bash
git clone https://github.com/jacobcowanr/InfinityKeys.git
cd InfinityKeys
git checkout v0.3.13
npm ci
npm start
```

- **Tests:** `npm test` (uses fake keys, a temp home directory, and the file keystore—never touches your live vault).
- **Package locally:** `npm run dist` on macOS, `npm run dist:win` on Windows, or `npm run dist:linux` on Linux (outputs to `dist/`). On macOS, if moving an unsigned build to `/Applications`, right-click → **Open** once or run `xattr -dr com.apple.quarantine /Applications/InfinityKeys.app`.
- **Testing side-by-side:** `scripts/make-testing-app.sh` builds an isolated `"InfinityKeys (Testing)"` copy using `INFINITYKEYS_HOME`, `INFINITYKEYS_KEYCHAIN_SERVICE`, `INFINITYKEYS_GATEWAY_PORT`, and `INFINITYKEYS_USER_DATA`.

### Now on Windows and Linux (0:45)

https://github.com/user-attachments/assets/51a73109-e0da-4495-97c2-5a6f71c16b9e

<p align="center"><sub>A 0:45 look at an earlier Windows 11 Arm64 build: installer, vault, gateway answering from PowerShell, and Tailscale settings. Linux ships as <code>.AppImage</code> and <code>.deb</code> for x64 and Arm64. <a href="https://infinitykeys.app/download">Get the current installers</a></sub></p>

---

## Universal key & gateway

Point an OpenAI-compatible (`/v1`), Anthropic or Gemini client at `http://127.0.0.1:8790`:

| Client | Configuration |
|---|---|
| **Any `/v1` SDK or agent** | `OPENAI_BASE_URL=http://127.0.0.1:8790/v1` · `OPENAI_API_KEY=<universal key>` · model `auto` |
| **Claude Code** | `ANTHROPIC_BASE_URL=http://127.0.0.1:8790/anthropic ANTHROPIC_AUTH_TOKEN=<universal key> claude` |
| **Gemini CLI** | `GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8790/gemini GEMINI_API_KEY=<universal key> gemini` |
| **DeepSeek Harness** | `infinitykeys run dsh` (or use `DEEPSEEK_BASE_URL=http://127.0.0.1:8790/deepseek` and `DEEPSEEK_API_KEY=<InfinityKeys key>`) |
| **Hermes Agent** | `hermes chat --provider custom --base-url http://127.0.0.1:8790/v1 --api-key <universal key> -m auto` |
| **Remote machine / VM** | Enable network access in **Settings → Tailscale Settings**, use `http://<lan-or-tailscale-ip>:8790/v1` with the **network access key** |
| **Scoped agent** | Mint a **unique key** with provider/model limits and a dollar budget under **Unique Keys** |

**Three universal keys.** A switch at the top of **Universal Key** moves between keys 1, 2 and 3. Each key has its own name, key and fallback chain, and can be copied and rotated on its own. Keys 2 and 3 answer only from their own chain, and only from this computer.

**Claude Code across compatible routes.** The `/anthropic` route tries your Anthropic keys first, then every other key in the fallback chain, translating between the Anthropic Messages and OpenAI Chat Completions formats (text, images, tool calls and streaming). That allows a compatible Groq, DeepSeek, OpenRouter, OmniRoute, or local model to answer when an Anthropic key fails or is missing. Translated replies carry an `x-infinitykeys-translated: openai` header. Extended-thinking blocks are not translated, and `count_tokens` is estimated.

**Gemini clients across compatible routes.** The `/gemini` route speaks the Gemini API (`generateContent`, `streamGenerateContent` with or without `alt=sse`, `countTokens`, and `GET /gemini/v1beta/models`), with the key in the `x-goog-api-key` header the way Google's SDKs send it. Google keys get the request as it was sent. Every other key in the fallback chain gets it translated to Chat Completions: text, images, function calling, JSON output (`responseSchema` / `responseJsonSchema`) and streaming. Google-only tools (Google Search, code execution) and thinking settings are left out for other providers, and `countTokens` is estimated for them. The model in the path goes to Google keys as written; `auto`, a smart-routing alias or a combo name works there too. Gemini CLI only uses the address when its saved sign-in is the Gemini API key: run `infinitykeys configure gemini` once (or pick **Use Gemini API key** in `/auth`). Otherwise version 0.72 stops with "Invalid auth method selected", or keeps talking to Google directly if it signs in with Google. It also prefers `GOOGLE_API_KEY` to `GEMINI_API_KEY`, so unset that, or use `infinitykeys run gemini`, which does both for the launch.

Routed responses can include `x-infinitykeys-key`, `x-infinitykeys-provider`, and `x-infinitykeys-attempts` headers. You can also run the gateway headless with `node src/cli/infinitykeys.js gateway`.

### Proof: one key, a real agent, a dead key (1:12)

https://github.com/user-attachments/assets/8c8f3964-a2ce-4b0d-bd94-8e690dba1e51

<p align="center"><sub>OpenCode receives only an <code>ik-…</code> key while a revoked Groq key sits first in the fallback chain. The 401 never reaches OpenCode: the gateway serves the request from the next live provider, marks the dead key invalid, and skips it on subsequent requests. <a href="https://infinitykeys.app/how-it-works#walkthrough">Step-by-step breakdown on infinitykeys.app</a></sub></p>

### InfinityKeys on a Linux server (1:00)

[![Watch the Linux server demo: InfinityKeys running on Linux](docs/assets/linux-server-demo.jpg)](https://infinitykeys.app/media/infinitykeys-linux-server.mp4)

<p align="center"><sub>InfinityKeys on Linux. The first provider is deliberately offline, so the gateway sends the same request to OpenRouter. Then, in a separate session on that server, DeepSeek Harness builds a neon brick breaker and fixes a bug after one follow-up. The wait is sped up. Narrated. <a href="https://github.com/jacobcowanr/InfinityKeys/raw/main/docs/assets/infinitykeys-linux-server.mp4">Download the MP4</a></sub></p>

### DeepSeek Harness in the terminal (1:07)

[![Watch the DeepSeek Harness demo: a neon brick breaker game built by the agent](docs/assets/deepseek-harness-demo.jpg)](https://infinitykeys.app/media/infinitykeys-deepseek-harness.mp4)

<p align="center"><sub>One command, <code>infinitykeys run dsh</code>, starts DeepSeek Harness through the gateway. Cerebras is out of credits, so OpenRouter answers the same request, and the agent builds a neon brick breaker. The first draft had a bug and took one follow-up; 37 failed requests were rescued along the way. The wait is sped up, and the log panel and counter are drawn from the gateway log. Narrated. <a href="https://github.com/jacobcowanr/InfinityKeys/raw/main/docs/assets/infinitykeys-deepseek-harness.mp4">Download the MP4</a></sub></p>

### Hermes Agent on the universal key (1:51)

[Watch the Hermes Agent demo](https://infinitykeys.app/media/infinitykeys-hermes-universal-key.mp4).

<p align="center"><sub>Real footage of the InfinityKeys app beside Hermes Agent, recorded in a Docker container with a fake demo vault. The universal key is copied in the app and pasted into Hermes, then the app's live activity shows each request Hermes makes: the Groq key is rejected (401) and the same request fails over to a local model on Ollama. Every <code>ik-</code> key is blanked.</sub></p>

```bash
hermes config set model.provider custom
hermes config set model.base_url http://127.0.0.1:8790/v1
hermes config set model.default auto
hermes config set model.api_key "<universal key>"   # copy it under Universal Key in the app
```

### Smart routing aliases

| Alias | Behaviour |
|---|---|
| `ik:free` | Only keys whose provider or model costs $0 |
| `ik:cheap` | Lowest estimated price first (free tiers first) |
| `ik:fast` | Free tiers first, then low-latency providers (Groq, Cerebras, SambaNova, Gemini…) |
| `ik:best` | Strong-model heuristic first (Opus, GPT-5, o3, Gemini 2.5 Pro, Sonnet…); free tiers win ties |

Override any alias in **Universal Key → Smart routing** or via MCP `set_model_routes`. Picking a provider loads the models it reports for a saved key; **Refresh models** loads them again. Click **Choose model** to open or load the list for the current provider. Select a model, enter an ID manually, or leave it blank for the chain/provider default, then click **Add**. Models are grouped by price label (see Tier keys below). **Free only** shows only the Free group. The OpenRouter and Nous Portal catalogs also show input/output USD rates per million tokens. **Cheap** means no listed per-request fee and base rates of at most $0.50 input and $2 output per million tokens; it is not a sale or a quality score. Optional tools, caching, or media can cost extra. In this picker, the labels and filter do not change routing or enforce a spending limit; tier keys do.


The model picker shows a moderation label separately from price. The official [OpenRouter catalog](https://openrouter.ai/docs/api/api-reference/models/get-models) reports whether a model's top provider moderates; it does not guarantee the behavior of the model or of another endpoint. Anything without verified catalog metadata shows **Moderation unknown**. These labels do not affect routing or guardrails.

**Development build:** In **Universal Key → Smart routing → ik:uncensored**, pick a specific saved OpenAI-compatible endpoint and its exact model ID. Select `ik:uncensored` in the client to use those targets. The alias starts off, never borrows the default fallback chain, and does not alter gateway guardrails, key limits, or the upstream model's behavior. Setting this route does not change which saved keys other aliases or the ordinary chain can use.

**Universal Key → Additional gateway keys** exposes the same independently revocable client keys as **Unique Keys**. Use the same gateway URL with a separate `ik-…` key per client. To use a target outside the default chain with an additional key, include its provider in that key's provider allowlist, and use an exact upstream model ID if setting a model limit.

### Tier keys

When you create a unique key (**Unique Keys → New unique key**), pick a tier. A tier key sends model `auto` through its smart-routing alias and refuses any model outside its tier, so a Free key never reaches a paid model.

| Tier | `auto` uses | May reach |
|---|---|---|
| Free | `ik:free` | Models InfinityKeys counts as $0: OpenRouter `:free` models, and on a free-tier provider its default model or the model you pinned in the fallback chain |
| Cheap | `ik:cheap` | Free models, plus models at most $0.50 input and $2.00 output per 1M tokens |
| Paid | `ik:best` | Any model |
| Custom (default) | the fallback chain | Whatever the provider and model limits allow (how unique keys worked before tiers) |

Limits (an estimated budget per day, month or in total, and an expiry date) work on any key, whatever its tier. A model with no known price counts as neither free nor cheap. Tier keys use InfinityKeys' own price list: a listed price covers that model and its dated versions (`gpt-4o-mini-2024-07-18`), not longer IDs (`gpt-4o-mini-search-preview` is unknown). A price override can only make a listed model stricter; a $0 override never makes a model free, and local models count as unknown, so use Custom or Paid for them. MCP agents can set the tier with `create_scoped_key`'s `tier` option.

Model pickers fetch a provider's current model list each time you pick that provider, newest models first. They group the models as **Free**, **Cheap**, **Discounted** (at least 10% below list price), **Full price** or **Price unknown**. Labels use the provider's own catalog prices when it reports them (OpenRouter, Nous). Otherwise they use the same rules as tier keys, so a model the picker calls Free or Cheap is one a Free or Cheap key can reach.

### Combos

A combo is your own named list of saved keys and models. Send its name as the `model` on `/v1`, `/anthropic` or `/gemini` and its strategy picks which target goes first; the others take over in the same request if it fails. On `/anthropic`, Anthropic keys in a combo are used directly and the rest are translated; on `/gemini`, Google keys are.

Strategies: priority, round robin, weighted, random, shuffled deck (each target once before any repeats), least used, cheapest first, fastest first, last known good, and best of two (samples two targets, starts with the better success rate and speed).

Build them in **Universal Key → Combos** or with the MCP tools `list_combos`, `set_combo` and `delete_combo`. Combo names show up in `GET /v1/models`. Unique keys and the network key only reach combo targets that are in the fallback chain or on a provider they are limited to, the same rule as aliases.

**Context fit** skips targets unlikely to fit a long request. Choose this strategy in the combo editor and enter each specific model ID and its documented context window (in tokens). InfinityKeys estimates input size, including tool definitions, and reserves the requested output limit (or 1,024 tokens if none is supplied). It keeps your normal order among eligible targets, does not shorten the prompt, and returns an error before contacting a provider if none can fit. The estimate is not the provider’s exact token count, especially for images or structured payloads. Context-fit combos bypass the response cache so changed limits apply to every request. In MCP, use `strategy: "context-fit"` with `contextTokens` for each target.

### Provider health

On top of each key's own cooldown, the gateway has two more safety nets:

- **Provider circuit breaker.** When one provider fails 3 times in a row within a minute (server errors, timeouts, dropped connections), all of its keys step back for 30 seconds. Then one request is let through as a test: if it fails the pause doubles (up to 5 minutes), if it works the provider is back. Self-hosted providers are tracked per address.
- **Per-model lockout.** When a provider says a model doesn't exist, was retired or your key can't use it, only that key and model step back for 15 minutes. The key stays healthy for its other models, and a 403 about a model no longer marks the key invalid.

Keys that stepped back are still tried last when nothing else answers. **Universal Key → Provider health** shows what is paused or locked out, with Reset buttons; the gateway log records each pause and lockout.

### Local text pipelines (opt-in)

A pipeline runs two explicit steps in order, such as extract facts and then rewrite them. It never replaces normal fallback or runs on its own. It only talks to Ollama on `127.0.0.1:11434`; run a trusted [local-only Ollama daemon](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features) and install the two tagged GGUF models beforehand. The same installed model can be used for both stages. InfinityKeys rejects known cloud models, never forwards your API keys, and doesn't offer paid fallback. Calls must use the universal key locally or an agent Unique Key explicitly enabled for local workflows, restricted to Ollama and exact tagged models. Existing scoped keys, network keys, browser sessions, and remote clients are not enabled.

Use `infinitykeys pipeline preview plan.json` with only a `stages` array of two objects, each with an exact `model` and `maxTokens` (1–512). Preview reports the two planned calls but sends no inference and doesn't check availability. For a run, add an `instruction` to each stage and add top-level `input` (text, up to 16 KiB) and `confirmLocal: true`. Then use `infinitykeys pipeline run request.json`. The equivalent local API routes are `POST /infinitykeys/pipelines/preview` and `POST /infinitykeys/pipelines/run`. A run verifies both installed models before calling either. Only stage one's result goes to stage two; if a stage fails, hits its output limit, or trips a guardrail, the pipeline stops without retrying. No tools, attachments, streaming, or response caching. Treat request JSON files as sensitive if they contain private input.

**Local fusion** uses the same input format and boundaries, but takes exactly three stages. The first two stages each draft from the original input without seeing each other’s answer. The third stage receives the input and both drafts and returns the synthesis. The calls run in order to limit resource use; a failed, truncated, or blocked draft stops synthesis. Use `infinitykeys fusion preview plan.json` or `infinitykeys fusion run request.json` (HTTP: `POST /infinitykeys/fusion/preview` and `POST /infinitykeys/fusion/run`). It does not broadcast to remote providers.

<a id="local-text-to-speech-macos"></a>

### Local text-to-speech (macOS and Windows)

Run `infinitykeys speech input.txt new-output.wav` with the gateway running. It creates a WAV file using the installed system voice on Windows or Samantha on macOS, and never sends text to a model provider. It refuses to overwrite an existing file or save audio inside a Git work tree. The equivalent API is `POST /infinitykeys/media/speech`, with JSON `{"input":"plain text"}` and the universal key on the local machine. Requests are limited to 1,600 UTF-8 bytes, one render at a time, with no speech markup. The gateway blocks recognized secrets, doesn't log the text or store the audio, and removes its temporary files. This endpoint is not available to network keys, scoped keys, browser pages, or Linux. It does not support voice cloning, transcription, or hosted voices.

### Offline audio transcription (macOS)

Run `infinitykeys transcribe input.wav` (or `input.mp3` / `input.aiff`) with the gateway running. It accepts mono 16-bit PCM WAV, MP3, or 16-bit PCM AIFF up to two minutes and prints an English transcript as JSON. It normalizes the audio to 16 kHz locally. The equivalent API is `POST /infinitykeys/media/transcribe` with raw audio bytes, matching `Content-Type: audio/wav`, `audio/mpeg`, or `audio/aiff`, and the universal key on this computer. No microphone access, cloud fallback, browser sessions, or network/scoped keys. Temporary audio and transcript files are removed, and the gateway does not log their contents.

Install [whisper.cpp](https://formulae.brew.sh/formula/whisper.cpp) via Homebrew and place the [GGML base.en model](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-base.en.bin) at `~/.local/share/infinitykeys-whisper/ggml-base.en.bin`. InfinityKeys verifies SHA-256 `a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002` before loading it. The model can mishear names or invent words in noisy or silent audio; review transcripts before relying on them.

### Offline image text recognition (macOS)

With the desktop gateway running, use `infinitykeys image-text screenshot.png` to extract visible text as JSON. It accepts one still PNG or JPEG, up to 8 MiB, 4,096 pixels per side, and 12 megapixels. The local API is `POST /infinitykeys/media/image-text` with raw image bytes, matching `Content-Type: image/png` or `image/jpeg`, and the universal key from the same computer. The bundled macOS helper uses Apple Vision, with no model download, cloud provider, browser or scoped-key access. The gateway does not save images or recognized text. This is OCR, not general image descriptions or video analysis. Review the output before relying on it, particularly with small text or unusual fonts.

### Offline image labeling (macOS)

With the desktop gateway running, use `infinitykeys image-labels photo.jpg` for up to eight labels and their confidence scores. This is Apple Vision image classification, not a captioning model. Labels can be broad, wrong, or absent; a score is not a guarantee. It accepts the same still PNG/JPEG limits as image text recognition. The local API is `POST /infinitykeys/media/image-labels` with raw image bytes, matching `Content-Type: image/png` or `image/jpeg`, and the universal key from this Mac. It does not send images to a provider or save images or labels.

### Offline video text recognition (macOS)

Use `infinitykeys video-text clip.mp4` (or `clip.mov` / `clip.avi`) to extract visible text from up to six sampled frames. It outputs JSON with millisecond timestamps; add `--plain` for a readable list. It does not interpret scenes, transcribe audio, or guarantee that brief on-screen text will be sampled.

On macOS, the CLI converts short local MP4/MOV files using an existing [Homebrew FFmpeg](https://formulae.brew.sh/formula/ffmpeg) installation and the system sandbox. Files must be 0.5–30 seconds, at most 4K and 48 MiB, with a supported video track (H.264, HEVC, MJPEG, MPEG-4, or AV1). Conversion uses a private temporary directory, blocks network access and external media references, discards audio, and removes the intermediate files afterward. Nothing is installed automatically. The local HTTP endpoint still accepts **only** single-stream, video-only MJPEG AVI using baseline JPEG frames, up to 30 seconds, 60 fps, 1920×1080 (or portrait), and 16 MiB. Send raw AVI bytes to `POST /infinitykeys/media/video-text` with `Content-Type: video/x-msvideo` and the universal key on the same Mac. The gateway sends only JPEG frames to the local Apple Vision helper and does not store or log the video or its text.

### Prompt budget and private remote diagnostics

- `infinitykeys prompt-budget preview plan.json` or MCP `preview_prompt_budget` estimates plain-text tokens by role from an explicitly supplied plan. Use a `segments` array of objects with `role` (instruction, history, context, request, or tool) and `text`. Optional fields: `contextWindow`, `reservedOutput`, and `compression: "adjacent-context-duplicates"`. The MCP host can retain its own tool arguments; don't send secrets to it.
- `infinitykeys prompt-budget diagnose plan.json` ranks plain context segments by estimated size and reports which ones to review first to meet `targetInputTokens` or the available window after the output reserve. Use zero-based `protectedIndexes` to keep specific context blocks out of the proposal. Instructions, request, history, tool text and context carrying metadata are excluded from the proposal. It returns indices and counts, not prompt text, and does not change your plan.
- `infinitykeys prompt-budget evaluate plan.json` compares the same plan against proposed replacements. Add a `replacements` array containing objects like `{"index":1,"text":"Shorter context","preserve":["must-keep phrase"]}`; indexes start at zero and may only point to plain `context` segments. It estimates savings and flags literal changes (numbers, links, selected phrases, and fenced code). It does not generate or apply a rewrite, contact a model, or prove that the meaning is unchanged.
- `infinitykeys prompt-budget compare plan.json` runs two text-only checks on one explicitly selected installed Ollama model. Add `model`, `replacements` as above, and `checks` such as `{"exactAnswer":"42","requiredLiterals":["42"]}`. It sends the original and proposed version to the trusted loopback Ollama service and reports pass/fail scores, not prompts or answers. Nothing is rewritten. Passing one check does not prove general equivalence.
- `infinitykeys prompt-budget compact plan.json new-plan.json` is an explicit local edit of a copy. It removes only exactly identical adjacent plain context segments, preserves instruction/history/request/tool content, and does not touch live inference or overwrite files. Estimates do not imply actual savings with a particular model.
- **Windows Hello:** On Windows 11, set up Windows Hello in Windows Settings and save an InfinityKeys app passcode under **Settings → Security**. Then enable **Use Windows Hello to unlock InfinityKeys and approve sensitive actions** and save. Windows verifies your PIN or biometrics; InfinityKeys never receives them. Hello also covers revealing or copying secrets, plaintext exports, and security changes. The app passcode remains a fallback. If multiple InfinityKeys profiles share the same Windows account, use their separate app passcodes. This is an app lock, not encryption of the vault key; the optional vault passphrase remains separate.
- **Windows updates and background operation:** In an installed Windows build, use **Settings → Check for updates**, then **Open downloads** when an installer is available. Unsigned releases are not installed automatically. Closing the window leaves the gateway running when the system tray icon is available; choose **Quit InfinityKeys** there to stop it.
- Universal Key → Fallback chain → **Check free hosted models**, or `infinitykeys hosted-catalog [nous|openrouter]`, lists exact zero-priced text variants with capped output from the providers’ current public catalogs. It does not send a key or prompt or add a fallback. A $0 listing is not a spend control.
- `infinitykeys hosted-preview vendor/model:free vendor/model:free` checks explicitly named free-plan models against OpenRouter's public catalog. It sends no prompts or credentials, and it does not enable hosted execution. Catalog prices cannot establish a zero bill for BYOK/private account routing. See the [hosted-workflow readiness gate](docs/hosted-workflow-readiness.md).
- [Private network verification](docs/private-network-verification.md) explains how to check the gateway from a second device without sending prompts.
- `infinitykeys network-doctor` reports counts of Tailscale/non-Tailscale binds and whether configured private interfaces are present. It doesn't expose the gateway, start a public tunnel, change network settings, send traffic, or claim a remote device can connect.
- Desktop **Settings → Language** switches core labels and navigation between English and Spanish. Untranslated screens and system dialogs remain in English.

### Provider catalog and vault-only credentials

The desktop provider picker sorts A–Z. **Nous Portal (Hermes)** and **OpenWhispr** personal/workspace credentials can be stored in the vault without enabling chat routing. Free hosted-model preview reads public catalogs without sending a prompt or API key; a published $0 price is not a guarantee about private-account billing or BYOK. Use **Settings → Language** to switch core desktop screens between English and Spanish; some strings or operating-system dialogs remain in English.

### Direct TypeSafe (Jev) keys

Choose **TypeSafe (Jev)** for a key issued by the TypeSafe console. InfinityKeys checks it with an authenticated `GET https://api.typesafe.ai/v1/models`, which does not run a model. Jev uses a decision API, not OpenAI Chat Completions, so a direct TypeSafe key does not go in the universal-key fallback chain. If you access TypeSafe models through OpenRouter instead, use a separate **OpenRouter** key.

### Gateway Guardrails

Open **Universal Key → Guardrails** to check outgoing request text for secrets, personal information, and common prompt-injection patterns before routing it. The defaults log counts for secrets and prompt injection and leave personal-info checks off. **Log** does not redact or block; redaction is opt-in because it can change text an agent was about to use, including a tool result. **Redact** replaces matches (secrets or personal info only); **Block** refuses the request. The guardrail log records counts, not matched text. These are heuristic checks, not a guarantee against leaks or prompt injection; they do not scan images or attachments. In MCP, call `configure_guardrails` without arguments to inspect modes; loosening any check requires approval in the app.

### Local Models (Ollama)

Open **Local Models** in the desktop app. It asks a trusted Ollama installation on `127.0.0.1:11434` which local models are already installed and which advertise vision or function tools. It does not download or start models automatically. For a vision model, **Caption image** lets you choose one local PNG or JPEG (up to 8 MiB and 12 megapixels) and returns a description without uploading it to a hosted provider. The equivalent local CLI is `infinitykeys image-caption photo.png --model qwen3.5:4b-q4_K_M`. Captions can be wrong; do not treat them as objective facts.

For a model with tools, the screen copies a command that pins DSH to that model: `infinitykeys run dsh --local-model qwen3.5:4b-q4_K_M -- --profile headless "Reply hello"`. The optional local mode uses only the selected installed model, never the vault fallback chain, and accepts text and function tools (not attachments). DSH tools and plugins still follow your own DSH permissions and configuration; local inference is not a network sandbox for the rest of DSH. For offline operation, [disable Ollama cloud features](https://docs.ollama.com/faq#how-do-i-disable-cloud-features). Use the normal `run dsh` command for the usual fallback chain.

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

---

## Rented GPU servers (Thunder Compute and RunPod)

If one of your keys points at a model you host on a rented GPU, InfinityKeys can switch that server on and off.

1. Save the server's model key as a **Custom** or **RunPod** key with its base URL, and save your Thunder Compute or RunPod account key beside it.
2. On the model key, choose **Link server**. Thunder needs a snapshot name, the port and the hardware (filled in from the running server when possible); RunPod needs the pod ID.
3. Use **Start**, **Stop** and, for Thunder, **Save snapshot**.

- **Make the model start with the server** (for example a systemd service). InfinityKeys starts the machine and waits for `/models` to answer; it does not run anything on it.
- **Thunder Compute has no pause.** Stop deletes the instance, and only when a ready snapshot of the linked name exists. Changes made after that snapshot are lost. Snapshots bill monthly until you delete them on Thunder's website.
- **A stopped RunPod pod still bills for its disk**, and may not get its GPU back at once.
- **Idle stop** is 20 minutes by default (0 turns it off). Only requests through InfinityKeys count as use, and it needs the app open on that profile and your computer awake. Restoring a backup turns it off; set the minutes again under **Edit link**.
- **From DSH (or any MCP agent):** the MCP server exposes `list_servers`, `server_start` and `server_stop`. They are off until you turn on **Let agents start and stop linked servers** in Agents & MCP; listing is always allowed and every start or stop is audited. The agent cannot change the idle auto-stop or save snapshots, and starting and stopping stay out of the CLI and the phone dashboard.

---

## Features & architecture details

- **Smart Import & Key Repair:** Drag-and-drop `.env`, JSON, YAML, CSV/TSV, shell scripts, PDFs, Word/PowerPoint/ODF, Excel, zip archives, or screenshots (on-device OCR on macOS). Automatically strips quotes, `Bearer `, `export `, line wraps, and zero-width characters.
- **Key swap and repair:** Broken or out-of-credit keys link directly to the provider's key page and watch your clipboard (only while the Replace box is open) to save and re-verify the new key.
- **Provider catalog & cloud credentials:** Browse free-tier signup references (`data/providers.json`) and store cloud credentials (R2, B2, S3, GCS, Supabase, etc. in `data/storage.json`). Availability, quotas, and charges are determined by each provider.
- **Team and agent access:** Manage named team-member and per-agent keys from one desktop vault. Scope and revoke access without handing out raw provider credentials.
- **Agent Monitor:** Hands a secret-free snapshot (health, chain, gateway log, usage, reminders) to the universal key, a saved API key, or a local CLI subscription (`claude -p`, `codex exec`, `hermes`, `grok`).
- **Network & Phone Dashboard:** Optional Tailscale/LAN binding (`Settings → Tailscale Settings`) serves a mobile dashboard at `http://<tailscale-ip>:8790/ui` with QR pairing.
- **13 WCAG-AA Themes:** Includes System default, Light, Dark, Dark & Red, Modern Galaxy, Pro Terminal, Colorblind (Okabe-Ito + shape/pattern cues), Cotton Candy, Lagoon, Matcha, Blue Hour, Daybreak, and Graphite.

<details>
<summary><b>Deep dive:</b> Failover rules, Usage & Caps, Response Cache, Leak Scanner, Key Register, Profiles & Backups</summary>

<br />

- **Failover & Cooling:** `401`/`402`/`403`/`429`/`5xx`/network errors and failed streams retry the next key in the same request. Out-of-credit keys (`402`, `429 insufficient_quota`, billing errors) are parked for 10 minutes (or `retry-after`). Rate-limited keys respect `retry-after` / `x-ratelimit-reset*`. Opt-in load spreading prefers keys with the highest remaining rate-limit headroom.
- **Usage, Caps & Unique Keys:** Tracks tokens (including streaming chunks) and estimates USD spend via `data/pricing.json` (with custom price overrides). Set daily/monthly caps (with **Use free-tier keys only** or **Block requests** on cap). Unique `ik-…` keys store only a SHA-256 hash and enforce provider/model allowlists, budgets, and expiry.
- **Response times & savings:** The Usage page shows, per provider, the median and p95 time until the first byte and for the whole answer (successful, uncached gateway requests). It also shows money saved: what cache hits would have cost, and what free-tier answers would have cost at the same model's list price (left out when no list price is known). The same figures come back from the `usage_summary` MCP tool and `infinitykeys usage`.
- **Response Cache (opt-in):** Caches identical non-streaming POST responses encrypted on disk (`~/.infinitykeys/cache/`), respecting `Cache-Control: no-store` and `x-infinitykeys-cache: off`.
- **Leak Scanner & Pre-Commit Hook:** Scans `~/Projects`, added folders, optional Obsidian vaults, and git history (last 300 commits) for known key formats or SHA-256 matches against your vault. Install a git pre-commit hook from **Settings → Git pre-commit hook** (`infinitykeys precommit`).
- **Key Register:** Assigns stable `K-001` numbers, purpose, environment, issue date, lifecycle (`active` / `superseded` / `revoked`), and `replacedBy`. Exports a **metadata-only** Markdown register (mode `600`).
- **Encrypted Backups & Exports:** Recovery backups (`scrypt` + `AES-256-GCM`) and portable `.ikexport.json` exports (`scrypt N=2^17` + `AES-256-GCM` with header AAD).
  For a device change, open **Settings → Recovery Backup** and choose **Restore on a new device** in an empty profile. This needs the saved `.ikbackup` file and its backup passphrase, not your old device or Web Vault login. Your keys, stored credentials and fallback order come over. Device unlock, gateway access keys and other settings do not. Set up unlock again and review routing and spend limits before reconnecting your clients with the new Universal Key.
- **Profiles:** Multiple isolated vaults under `~/.infinitykeys/profiles/<id>/`, each with its own keystore entry, theme, gateway state, and lock.
- **Audit Trail:** Append-only `~/.infinitykeys/audit.jsonl` (mode `600`, rotates at 5 MB) with secret redaction.

</details>

---

## MCP server

The MCP server is a separate process and can run when the desktop window is closed. Operations that require an app approval still need the app running:

```bash
claude mcp add infinitykeys --scope user -- node /path/to/InfinityKeys/src/mcp/server.js
# Or target a specific profile:
claude mcp add infinitykeys-work --scope user -- node /path/to/InfinityKeys/src/mcp/server.js --profile Work
```

OpenClaw users can add the generated entry from **InfinityKeys → Agents & MCP** under `mcp.servers` in `~/.openclaw/openclaw.json`. The generated entry uses this installation's local MCP command and environment, so each OpenClaw user should copy the snippet from their own InfinityKeys install.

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

---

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

---

## Security model

- **Automated testing:** This repository has automated tests for the desktop app. The [ARTEX record](https://infinitykeys.app/security#artex) covers a signed-out website check, not the desktop app or authenticated Web Vault. It is not an independent audit.
- **Protected:** `vault.enc` is encrypted with `AES-256-GCM`; the data key is stored in the macOS Keychain, protected by Windows DPAPI, or stored in an owner-only file on Linux. Desktop MCP raw secret reads follow the profile’s Off, Ask, or On setting and are not needed for normal gateway routing. Vault writes by agents require a click in **ask** mode. Touch ID, Windows Hello, or your app passcode can protect sensitive app actions as supported by your platform. Windows Hello is an app lock, not encryption of the vault key.
- **Honest boundary:** Without the optional **Vault passphrase** (`Settings → Security → Vault passphrase`), any process running under your OS user (including an AI agent with shell access) can read your keystore entry and decrypt `vault.enc`. Enabling the vault passphrase encrypts the stored data key with `scrypt` + `AES-256-GCM` at rest. Plain-LAN network mode uses unencrypted HTTP—prefer Tailscale.

Full threat model: **[SECURITY.md](SECURITY.md)** · Release history: **[CHANGELOG.md](CHANGELOG.md)**

---

## Author & license

Created and maintained by **[Jacob Cowan](https://github.com/jacobcowanr)**. Released under the **[MIT License](LICENSE)**. Contributions are welcome—see **[CONTRIBUTING.md](CONTRIBUTING.md)**.
