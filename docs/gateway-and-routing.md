# Gateway and routing

[← InfinityKeys](../README.md) · [All guides](index.md)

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

### Smart routing aliases

| Alias | Behaviour |
|---|---|
| `ik:free` | Only models known to be free, also when you set the list yourself |
| `ik:cheap` | Models known to be free first, then the lowest list price; unknown prices last |
| `ik:fast` | Free models first, then low-latency providers (Groq, Cerebras, SambaNova, Gemini…) |
| `ik:best` | Strong-model heuristic first (Opus, GPT-5, o3, Gemini 2.5 Pro, Sonnet…); free models win ties |

Override any alias in **Universal Key → Smart routing** or via MCP `set_model_routes`. Picking a provider loads the models it reports for a saved key; **Refresh models** loads them again. Click **Choose model** to open or load the list for the current provider. Select a model, enter an ID manually, or leave it blank for the chain/provider default, then click **Add**. Models are grouped by price label (see Tier keys below). **Free only** shows only the Free group. The OpenRouter and Nous Portal catalogs also show input/output USD rates per million tokens. **Cheap** means no listed per-request fee and base rates of at most $0.50 input and $2 output per million tokens; it is not a sale or a quality score. Optional tools, caching, or media can cost extra. In this picker, the labels and filter do not change routing or enforce a spending limit; tier keys do.


The model picker shows a moderation label separately from price. The official [OpenRouter catalog](https://openrouter.ai/docs/api/api-reference/models/get-models) reports whether a model's top provider moderates; it does not guarantee the behavior of the model or of another endpoint. Anything without verified catalog metadata shows **Moderation unknown**. These labels do not affect routing or guardrails.

**Development build:** In **Universal Key → Smart routing → ik:uncensored**, pick a specific saved OpenAI-compatible endpoint and its exact model ID. Select `ik:uncensored` in the client to use those targets. The alias starts off, never borrows the default fallback chain, and does not alter gateway guardrails, key limits, or the upstream model's behavior. Setting this route does not change which saved keys other aliases or the ordinary chain can use.

**Universal Key → Additional gateway keys** exposes the same independently revocable client keys as **Unique Keys**. Use the same gateway URL with a separate `ik-…` key per client. To use a target outside the default chain with an additional key, include its provider in that key's provider allowlist, and use an exact upstream model ID if setting a model limit.

### Tier keys

When you create a unique key (**Unique Keys → New unique key**), pick a tier. A tier key sends model `auto` through its smart-routing alias and refuses any model outside its tier, so a Free key never reaches a paid model.

| Tier | `auto` uses | May reach |
|---|---|---|
| Free | `ik:free` | Models InfinityKeys counts as $0: OpenRouter `:free` models, and on a free-tier provider its default model. Pinning another model in the fallback chain doesn't make it free |
| Cheap | `ik:cheap` | Free models, plus models at most $0.50 input and $2.00 output per 1M tokens. A model you pinned is judged by its list price; one with no known price is refused |
| Paid | `ik:best` | Any model |
| Custom (default) | the fallback chain | Whatever the provider and model limits allow (how unique keys worked before tiers) |

Usage, caps, budgets, `ik:free` and `ik:cheap` count a model at its list price unless it is known to be free: an OpenRouter `:free` model, the default model of a provider with a free tier, or a model you priced at $0 yourself. If your free tier covers another model, set its price to 0 under **Usage → Price overrides**: `{"groq/openai/gpt-oss-120b": {"in": 0, "out": 0}}` for one model, or `{"groq/": {"in": 0, "out": 0}}` for all of a provider's. A $0 price you set doesn't open the Agent Workspace's free-only mode; allow paid models there instead. Once a cap is reached in fallback mode, only models known to be free still answer.

Limits (an estimated budget per day, month or in total, and an expiry date) work on any key, whatever its tier. A model with no known price counts as neither free nor cheap. Tier keys use InfinityKeys' own price list: a listed price covers that model and its dated versions (`gpt-4o-mini-2024-07-18`), not longer IDs (`gpt-4o-mini-search-preview` is unknown). A price override can only make a listed model stricter; a $0 override never makes a model free, and local models count as unknown, so use Custom or Paid for them. MCP agents can set the tier with `create_scoped_key`'s `tier` option.

Model pickers fetch a provider's current model list each time you pick that provider, newest models first. They group the models as **Free**, **Cheap**, **Discounted** (at least 10% below list price), **Full price** or **Price unknown**. Labels use the provider's own catalog prices when it reports them (OpenRouter, Nous). Otherwise they use the same rules as tier keys, so a model the picker calls Free or Cheap is one a Free or Cheap key can reach.

### OpenCode Go

OpenCode Go needs one conversation ID per chat. InfinityKeys takes it from the `x-opencode-session`, `x-claude-code-session-id`, `x-session-affinity` or `session-id` header your app sends, and passes on a hashed stand-in. The Agent Workspace and built-in tests supply their own. With no ID, Go entries are skipped and the next one in your list answers; if Go is the only choice, the request is refused before anything is sent.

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

### What a provider switch costs

Providers keep their prompt caches to themselves. When a conversation moves to another key or model, the new one reads the whole prompt again at full price. **Activity → Usage → Provider switches** adds that up, and each switched answer is marked in **Keys Audit**. The audit entry holds the reason (`failover` or `route`), what it moved from, the tokens read again and the extra cost.

- **Tokens read again** are what the last provider reported as cached on the previous turn, up to the size of the new prompt, minus what the new provider found in its own cache. Some providers report what they read from the cache but not what they added to it, so the real number can be higher.
- **Extra cost** is those tokens at the price paid, minus the same tokens at the new model's cache price. It is an estimate.
- **Unknown, not $0:** the cost is unknown when either provider doesn't report cached tokens, the last one reported no cache reads (only Anthropic reports everything it stores), the model has no known cache price, or more than 5 minutes passed since the last turn, because the old cache may have expired by then.

Conversations are recognised in memory while the gateway runs. The log gets a random run ID, never your prompt or a hash of it.

To switch less often, use a combo with the **last known good** strategy. It stays with the provider that answered last instead of going back to the first one in the list.

### Prompt budget and private remote diagnostics

- `infinitykeys prompt-budget preview plan.json` or MCP `preview_prompt_budget` estimates plain-text tokens by role from an explicitly supplied plan. Use a `segments` array of objects with `role` (instruction, history, context, request, or tool) and `text`. Optional fields: `contextWindow`, `reservedOutput`, and `compression: "adjacent-context-duplicates"`. The MCP host can retain its own tool arguments; don't send secrets to it.
- `infinitykeys prompt-budget diagnose plan.json` ranks plain context segments by estimated size and reports which ones to review first to meet `targetInputTokens` or the available window after the output reserve. Use zero-based `protectedIndexes` to keep specific context blocks out of the proposal. Instructions, request, history, tool text and context carrying metadata are excluded from the proposal. It returns indices and counts, not prompt text, and does not change your plan.
- `infinitykeys prompt-budget evaluate plan.json` compares the same plan against proposed replacements. Add a `replacements` array containing objects like `{"index":1,"text":"Shorter context","preserve":["must-keep phrase"]}`; indexes start at zero and may only point to plain `context` segments. It estimates savings and flags literal changes (numbers, links, selected phrases, and fenced code). It does not generate or apply a rewrite, contact a model, or prove that the meaning is unchanged.
- `infinitykeys prompt-budget compare plan.json` runs two text-only checks on one explicitly selected installed Ollama model. Add `model`, `replacements` as above, and `checks` such as `{"exactAnswer":"42","requiredLiterals":["42"]}`. It sends the original and proposed version to the trusted loopback Ollama service and reports pass/fail scores, not prompts or answers. Nothing is rewritten. Passing one check does not prove general equivalence.
- `infinitykeys prompt-budget compact plan.json new-plan.json` is an explicit local edit of a copy. It removes only exactly identical adjacent plain context segments, preserves instruction/history/request/tool content, and does not touch live inference or overwrite files. Estimates do not imply actual savings with a particular model.
- **Windows Hello:** On Windows 11, set up Windows Hello in Windows Settings and save an InfinityKeys app passcode under **Settings → Security**. Then enable **Use Windows Hello to unlock InfinityKeys and approve sensitive actions** and save. Windows verifies your PIN or biometrics; InfinityKeys never receives them. Hello also covers revealing or copying secrets, plaintext exports, and security changes. The app passcode remains a fallback. If multiple InfinityKeys profiles share the same Windows account, use their separate app passcodes. This is an app lock, not encryption of the vault key; the optional vault passphrase remains separate.
- **Windows updates and background operation:** In an installed Windows build, use **Settings → Check for updates**, then **Open downloads** when an installer is available. Unsigned releases are not installed automatically. Closing the window leaves the gateway running when the system tray icon is available; choose **Quit InfinityKeys** there to stop it.
- Universal Key → Fallback chain → **Check free hosted models**, or `infinitykeys hosted-catalog [nous|openrouter]`, lists exact zero-priced text variants with capped output from the providers’ current public catalogs. It does not send a key or prompt or add a fallback. A $0 listing is not a spend control.
- `infinitykeys hosted-preview vendor/model:free vendor/model:free` checks explicitly named free-plan models against OpenRouter's public catalog. It sends no prompts or credentials, and it does not enable hosted execution. Catalog prices cannot establish a zero bill for BYOK/private account routing. See the [hosted-workflow readiness gate](hosted-workflow-readiness.md).
- [Private network verification](private-network-verification.md) explains how to check the gateway from a second device without sending prompts.
- `infinitykeys network-doctor` reports counts of Tailscale/non-Tailscale binds and whether configured private interfaces are present. It doesn't expose the gateway, start a public tunnel, change network settings, send traffic, or claim a remote device can connect.
- Desktop **Settings → Language** switches core labels and navigation between English and Spanish. Untranslated screens and system dialogs remain in English.

### Provider catalog and vault-only credentials

The desktop provider picker sorts A–Z. **Nous Portal (Hermes)** and **OpenWhispr** personal/workspace credentials can be stored in the vault without enabling chat routing. Free hosted-model preview reads public catalogs without sending a prompt or API key; a published $0 price is not a guarantee about private-account billing or BYOK. Use **Settings → Language** to switch core desktop screens between English and Spanish; some strings or operating-system dialogs remain in English.

### Direct TypeSafe (Jev) keys

Choose **TypeSafe (Jev)** for a key issued by the TypeSafe console. InfinityKeys checks it with an authenticated `GET https://api.typesafe.ai/v1/models`, which does not run a model. Jev uses a decision API, not OpenAI Chat Completions, so a direct TypeSafe key does not go in the universal-key fallback chain. If you access TypeSafe models through OpenRouter instead, use a separate **OpenRouter** key.

### Gateway Guardrails

Open **Universal Key → Guardrails** to check outgoing request text for secrets, personal information, and common prompt-injection patterns before routing it. The defaults log counts for secrets and prompt injection and leave personal-info checks off. **Log** does not redact or block; redaction is opt-in because it can change text an agent was about to use, including a tool result. **Redact** replaces matches (secrets or personal info only); **Block** refuses the request. The guardrail log records counts, not matched text. These are heuristic checks, not a guarantee against leaks or prompt injection; they do not scan images or attachments. In MCP, call `configure_guardrails` without arguments to inspect modes; loosening any check requires approval in the app.

## Rented GPU servers (Thunder Compute and RunPod)

If one of your keys points at a model you host on a rented GPU, InfinityKeys can switch that server on and off.

1. Save the server's model key as a **Custom** or **RunPod** key with its base URL, and save your Thunder Compute or RunPod account key beside it.
2. On the model key, choose **Link server**. Thunder needs a snapshot name, the port and the hardware (filled in from the running server when possible); RunPod needs the pod ID.
3. Use **Start**, **Stop** and, for Thunder, **Save snapshot**.

- **Make the model start with the server** (for example a systemd service). InfinityKeys starts the machine and waits for `/models` to answer; it does not run anything on it.
- **Thunder Compute has no pause.** Stop deletes the instance, and only when a ready snapshot of the linked name exists. Changes made after that snapshot are lost. Snapshots bill monthly until you delete them on Thunder's website.
- **A stopped RunPod pod still bills for its disk**, and may not get its GPU back at once.
- **Idle stop** is 20 minutes by default (0 turns it off). Only requests through InfinityKeys count as use, and it needs the app open on that profile and your computer awake. Restoring a backup turns it off; set the minutes again under **Edit link**.
- **From DSH (or any MCP agent):** the MCP server exposes `list_servers`, `server_start` and `server_stop`. They are off until you turn on **Let agents start and stop linked servers** in Agent Workspace → Tools & Permissions; listing is always allowed and every start or stop is audited. The agent cannot change the idle auto-stop or save snapshots, and starting and stopping stay out of the CLI and the phone dashboard.
