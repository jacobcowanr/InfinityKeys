# <img src="docs/assets/logo-3d.jpg" alt="" width="44" valign="middle"> InfinityKeys

<p align="center">
  <img src="docs/assets/banner-3d.jpg" alt="InfinityKeys — One vault. One key. Every AI provider." width="100%">
</p>

<p align="center"><b>One vault. One key. Every AI provider.</b><br>A local, encrypted API-key vault for macOS, Windows and Linux, with a built-in gateway and MCP server for your AI agents.</p>

<p align="center">Created and maintained by <a href="https://github.com/jacobcowanr"><b>Jacob Cowan</b></a> · MIT licensed · <b>macOS, Windows and Linux</b></p>

<p align="center"><a href="https://infinitykeys.app"><b>infinitykeys.app</b></a> · <a href="https://infinitykeys.app/how-it-works">How it works</a> · <a href="https://infinitykeys.app/features">Features</a> · <a href="https://infinitykeys.app/security">Security</a> · <a href="https://infinitykeys.app/vault">Web vault</a> · <a href="https://infinitykeys.app/download">Download</a> · <a href="https://github.com/jacobcowanr/InfinityKeys/releases/latest">Releases</a></p>

A local desktop vault for API keys, inspired by the "secrets for developers and agents" idea behind tools like Infisical, but built for one person and their AI agents.

## Download

The latest build is **[InfinityKeys 0.3.3 on GitHub Releases](https://github.com/jacobcowanr/InfinityKeys/releases/tag/v0.3.3)**, also on [infinitykeys.app/download](https://infinitykeys.app/download).

| Platform | Files |
| --- | --- |
| macOS (Apple Silicon) | `.dmg`, `.zip` |
| Windows (x64 and Arm64) | Setup `.exe` installer, portable `.zip` |
| Linux (x64 and Arm64) | `.AppImage`, `.deb` |

The builds aren't code-signed yet, so your OS warns on first launch. The [release notes](https://github.com/jacobcowanr/InfinityKeys/releases/tag/v0.3.3) have the steps for each platform, and GitHub lists a SHA-256 for every file.

## Demo video

https://github.com/user-attachments/assets/2906dd8a-f341-4116-94e8-2a9005f6865e

<p align="center">A 1:54 tour of the desktop app, all 13 themes and the web vault at infinitykeys.app. <a href="docs/assets/infinitykeys-demo.mp4">Download the video</a>.</p>

## At a glance

- **Encrypted local vault** for your API keys, with live health checks for every key.
- **One universal key** (`ik-…`) that fails over between providers inside the same request.
- **A local gateway and an MCP server**, so agents use keys without you pasting them around.
- **Unique per-agent keys** with budgets, expiry and revoke; a local audit trail; an approval prompt before an agent can read a raw secret.
- **A web vault at [infinitykeys.app/vault](https://infinitykeys.app/vault)** for when you are away from the Mac. It is a separate vault, sealed in the browser with your passphrase (PBKDF2 and AES-256-GCM); the passphrase is never sent to the server. It can import a desktop export, and you can try it with fake keys at [infinitykeys.app/vault?demo=1](https://infinitykeys.app/vault?demo=1).
- **Nothing leaves your Mac** except the requests you send to the providers you chose. See the [Security model](#security-model) for what this does and does not protect against.

**Quick start:** clone, then `npm ci && npm start` (details under [Run](#run)). Builds are unsigned for now.

## How it works

Agents talk to one local gateway with one key. The gateway adds the real provider key from the encrypted vault, and the vault's data key lives in the macOS Keychain.

<p align="center"><img src="docs/diagrams/architecture.svg" alt="Diagram: agents connect to a local gateway, which reads the encrypted vault and forwards requests to AI providers" width="100%"></p>

When a key runs out of credits or gets rate-limited, the gateway moves to the next key in your fallback chain inside the same request, so the agent's session never drops.

<p align="center"><img src="docs/diagrams/failover.svg" alt="Diagram: a request fails over from key 1 to key 2 to key 3 and returns 200 OK" width="100%"></p>

Agents never need a real key, and a request for a raw secret has to get through several layers. These layers have limits, which are written down in [SECURITY.md](SECURITY.md).

<p align="center"><img src="docs/diagrams/security-layers.svg" alt="Diagram: five security layers from agent keys down to the macOS Keychain" width="78%"></p>

The website goes further: [How it works](https://infinitykeys.app/how-it-works) follows one recorded request through the gateway, [Features](https://infinitykeys.app/features) has a 3D diagram for each part (failover, the vault, Agent Monitor, MCP approvals, Tailscale access and the free-provider list), and [Security](https://infinitykeys.app/security) lists what is protected and what is not.

## Screenshots

Real screenshots of the app, taken on a throwaway demo vault with fake keys (`scripts/make-screenshots.sh` regenerates them).

| | |
|---|---|
| <img src="docs/screenshots/vault.png" alt="Vault"><br>**Vault**: health at a glance, keys to swap, import, paste, lock | <img src="docs/screenshots/universal-key.png" alt="Universal key"><br>**Universal key** and the fallback chain |
| <img src="docs/screenshots/connect-agent.png" alt="Agents and MCP"><br>**Agents & MCP**: approval mode and ready-made snippets | <img src="docs/screenshots/free-providers.png" alt="Free providers"><br>**Free Providers**: signup links and one-click insert |
| <img src="docs/screenshots/agent-review.png" alt="Agent Monitor"><br>**Agent Monitor**: a secret-free snapshot reviewed by the agent you pick | <img src="docs/screenshots/appearance.png" alt="Appearance"><br>**Appearance**: thirteen themes, including Colorblind, Pro Terminal and Graphite |

## Web vault

**[Open the web vault](https://infinitykeys.app/vault)** · **[Try the demo, no account needed](https://infinitykeys.app/vault?demo=1)**

The web vault at infinitykeys.app is a second, separate vault that runs in your browser. Your passphrase encrypts it in the browser (PBKDF2-SHA-256 at 600,000 iterations, then AES-256-GCM) and is never sent to the server. **Every feature below is free right now.**

| Section | What you can do |
|---|---|
| **Keys** | Add, reveal, copy, edit and delete keys. Import an encrypted desktop export (`.ikexport.json`). Change the passphrase. |
| **Keys Audit** | Check every key against its provider's own auth endpoint, straight from your browser, with a check history. The plaintext key is never sent to InfinityKeys or Supabase. |
| **Free Providers** | Browse the 81 providers with a free tier: search, filter by category, open the signup page, or insert one as a new key. |
| **Universal Key** | Keep your universal key, plan the fallback chain and the model for each key, and set load spreading. Copy the gateway base URLs. |
| **Embed an Agent** | Copy setup snippets for Claude Code, Claude Desktop, Cursor, Hermes and other agents, and choose what happens when an agent calls `get_secret`. |
| **Usage** | Load `~/.infinitykeys/usage.json` from your Mac to see tokens and estimated cost by provider, key and agent. Save daily and monthly caps. |
| **Agent Monitor** | Write the same secret-free snapshot the Mac app uses, and save your automatic-run interval. |
| **Diagnostics** | Vault health and browser checks, with no secret in them. |

Sign in with email and a password, or a 6-digit email code. Light and dark modes, and an auto-lock timer, are in the top bar. The gateway, failover, Touch ID, Keychain, MCP server and leak scan need the Mac app: the website stores your plan, it never forwards requests or provider keys.

Screenshots of the demo vault (fake keys only, every key masked):

| | |
|---|---|
| <img src="docs/screenshots/web/web-sign-in.png" alt="Web vault sign-in"><br>**Sign in**: email and password, or an email code | <img src="docs/screenshots/web/web-keys.png" alt="Web vault keys"><br>**Keys**: status for every key, reveal, copy, edit |
| <img src="docs/screenshots/web/web-keys-audit.png" alt="Web vault keys audit"><br>**Keys Audit**: each key checked from your browser | <img src="docs/screenshots/web/web-free-providers.png" alt="Web vault free providers"><br>**Free Providers**: 81 free tiers, search and insert |
| <img src="docs/screenshots/web/web-universal-key.png" alt="Web vault universal key"><br>**Universal Key**: the key, base URLs and fallback chain | <img src="docs/screenshots/web/web-embed-agent.png" alt="Web vault embed an agent"><br>**Embed an Agent**: snippets and the `get_secret` setting |
| <img src="docs/screenshots/web/web-usage.png" alt="Web vault usage"><br>**Usage**: tokens, estimated cost and caps | <img src="docs/screenshots/web/web-agent-review.png" alt="Web vault agent monitor"><br>**Agent Monitor**: secret-free snapshot and reports |

## Website

**[infinitykeys.app](https://infinitykeys.app)** explains the app page by page. Screenshots of the live site:

| | |
|---|---|
| <a href="https://infinitykeys.app"><img src="docs/screenshots/site/site-home.png" alt="infinitykeys.app home page"></a><br>**[Home](https://infinitykeys.app)**: what InfinityKeys is, in one screen | <a href="https://infinitykeys.app/how-it-works"><img src="docs/screenshots/site/site-how-it-works.png" alt="How it works page with the recorded test and step card"></a><br>**[How it works](https://infinitykeys.app/how-it-works)**: the recorded test, with a card for each step as the video plays |
| <a href="https://infinitykeys.app/features"><img src="docs/screenshots/site/site-features.png" alt="Features page failover diagram"></a><br>**[Features](https://infinitykeys.app/features)**: a 3D diagram for each part, starting with failover | <a href="https://infinitykeys.app/tailscale-setup"><img src="docs/screenshots/site/site-tailscale-setup.png" alt="Tailscale setup page, steps 1 to 3"></a><br>**[Tailscale setup](https://infinitykeys.app/tailscale-setup)**: step by step, from install to the phone dashboard |
| <a href="https://infinitykeys.app/security"><img src="docs/screenshots/site/site-security.png" alt="Security page"></a><br>**[Security](https://infinitykeys.app/security)**: what is protected, and what is not | |

On a phone:

| | | |
|---|---|---|
| <img src="docs/screenshots/site/phone-home.png" alt="Home page on a phone" width="240"><br>**Home** | <img src="docs/screenshots/site/phone-features-diagram.png" alt="Tailscale diagram on a phone" width="240"><br>**Diagrams** fit the screen | <img src="docs/screenshots/site/phone-menu.png" alt="Site menu open on a phone" width="240"><br>**Menu** |

## Features

- **Encrypted vault.** Keys are stored with AES-256-GCM in `~/.infinitykeys/vault.enc`. The data key lives in the macOS Keychain (item "InfinityKeys Vault"), so a copied `vault.enc` is useless on its own. The Keychain item is **not** bound to the app: anything running as you can read it (see [Security model](#security-model)).
- **Document and screenshot import.** Drop any of these anywhere on the window (up to 25 MB each). The format is detected from the file's contents, not its extension.

  | Format | How it's read |
  |---|---|
  | PDF | Text layer; scanned or image-only PDFs fall back to OCR (first 20 pages) |
  | Screenshots and photos (PNG, JPEG, HEIC, TIFF, GIF, WebP) | Apple Vision OCR, on-device and offline, autocorrect off |
  | Word `.docx`, PowerPoint `.pptx`, OpenDocument `.odt/.ods/.odp`, RTF | Text and tables |
  | Excel `.xlsx`, CSV/TSV | Cells. A column headed "API Key", "Token" or "Secret" is read and labelled with that row's name. Password columns are never imported |
  | Zip archives | Every readable file inside (not nested zips) |
  | `.env`, JSON, YAML, shell, notes | As below |

  OCR'd keys are flagged so you double-check look-alike characters (0/O, 1/l/I); the health check confirms them. Legacy `.doc/.xls/.ppt` and Apple Pages/Numbers/Keynote files are skipped, with a message telling you which format to export to. Agents can do the same through the MCP `import_keys_from_file` tool.
- **File import with key repair.** Drop `.env`, JSON (including MCP configs), YAML, CSV, shell scripts, or plain notes anywhere on the window. InfinityKeys finds every API key and identifies the provider from the key format, or from the variable name if the format doesn't say. It then repairs formatting: surrounding quotes, `Bearer ` and header prefixes, `export VAR=`, keys wrapped across lines, invisible or zero-width characters, smart quotes and dashes, wrong prefix case or separator (`GSK-…` → `gsk_…`), doubled prefixes, and trailing commas. Placeholders, duplicates, and truncated keys are flagged. You review everything before it's saved. The add-key box applies the same repairs as you paste.
- **One-click swap for bad keys.** Every invalid, out-of-credit or erroring key gets a direct link to its provider's API-key page (for example **OpenAI key page ↗**) and a **Swap** button.
  - Swap opens that page in your browser and a Replace box in the app.
  - Copy the new key at the provider and InfinityKeys picks it up from your clipboard (only while the box is open, and only if it matches the provider), fixes its formatting, saves it, and re-checks it straight away.
  - Swap buttons also appear in the **Keys to swap** panel and on the fallback chain.
  - Clicking a "key stopped working" notification starts the same flow.
  - Set a custom key page per key under **Edit → Advanced**.
  - The MCP `list_keys` tool returns a `replaceAt` link for bad keys, and the Agent Monitor puts these links in its reports.
- **Live health checks.** Every key is tested against its provider (`valid`, `invalid`, `rate_limited`, `no_credits`, `error`). Checks run on startup and on a schedule, and you get a notification when a key breaks.
- **Universal key with automatic fallback.** One local key, `ik-…`, works for every agent. The gateway on `127.0.0.1:8790` tries your fallback chain in order. If a key fails (bad key, out of credits, rate-limited, provider down), it retries the next key **in the same request**, so sessions don't die. Keys marked invalid are still tried as a last resort, and a key heals back to valid if it works.
- **MCP server** for Claude Code, Claude Desktop, Cursor, Hermes, and any other MCP client. It works even when the app window is closed.
- **Free-provider directory.** 85+ providers with free API keys, each with **Get key** (signup link) and **Insert** (pre-filled add form). The list auto-updates from an optional feed URL. The category menu only offers categories that have something to show.
- **Free cloud storage directory.** Under the providers on **Free Providers**: 17 free storage services with sign-up links. Object storage (Cloudflare R2, Backblaze B2, AWS S3, Google Cloud Storage, Oracle, IBM, Supabase) also has a **Get access keys** link, and R2, B2 and S3 have an **Add credential** button that opens the cloud-credential form already set to that service. File-sync drives (Google Drive, OneDrive, MEGA, pCloud, Koofr, Filen, Icedrive, Proton Drive, Box, Dropbox) don't issue API keys. The list is `data/storage.json`; free amounts change, so confirm them on each site.
- **Agent Monitor (pick any agent).** InfinityKeys checks every key, then hands a secret-free snapshot (health, chain, gateway log, usage, reminders) to the agent you pick on the **Agent Monitor** page, which writes the report:
  - **Universal key (auto-failover)**, the default: goes through the local gateway, so if one provider runs out the next one answers. Model `auto` or an `ik:` alias.
  - **Subscriptions, using the login already on this Mac** (no API key): Claude Code (Claude Pro/Max, `claude -p`), OpenAI Codex CLI (ChatGPT Plus/Pro, `codex exec`), Hermes Agent (its own provider, e.g. Nous Portal) and Grok Build (`grok`, signed in with your Grok subscription). Each shows **Signed in**, **Not signed in** or **Not installed**. InfinityKeys only checks that the CLI and its login file exist; it never reads, copies or stores their tokens. The prompt goes on stdin, except for Grok Build, which reads it from a temporary file inside your temp folder that is deleted straight after the run. The CLIs run without tools.
  - **One of your saved API keys**, called directly at its provider (only providers you've saved keys for, like the chain picker).
  - An optional model per choice, with sensible defaults. The choice is saved; `infinitykeys monitor` uses it too.
- **Appearance.** **Settings → Appearance** has clickable live previews of each theme: **System default** (follows macOS light/dark, live), Dark, Light, **Dark & Red**, **Modern Galaxy** (cream pages with a purple-galaxy sidebar), **Pro Terminal** (macOS Terminal's Pro profile: black, #F2F2F2 text, Terminal's ANSI green/cyan/red/yellow, a glossy black sidebar, and the ∞ logo after each page title in the theme's colors), **Colorblind** (Okabe-Ito colors; every status also gets a shape ✓ ✕ ◷ $ ○ and bad states a pattern), **Cotton Candy** (pink and lilac, royal-blue buttons and charts, yellow highlights), **Lagoon** (deep teal with turquoise), **Matcha** (sage and ivory with a forest-green sidebar), **Blue Hour** (white pages, midnight-navy sidebar and chart panel, warm-yellow controls), **Daybreak** (cream with brick red and mint charts) and **Graphite** (charcoal with a carbon-fiber weave and violet controls; solid charcoal with background effects off). On top of any theme: text size, corner roundness and a switch for background effects. Every theme uses the same fonts (monospace only for keys and code). Text in every theme meets WCAG AA (4.5:1), checked by the tests. The theme applies before the first paint and also on the phone dashboard. Screenshots: `docs/themes/`.
- **Delete and Remove all.** Every key list has a **Delete** button (it also takes the key out of the fallback chain). **Settings → Danger zone → Remove all data…** clears every key, cloud credential and the chain from the current profile. It needs Touch ID or your app passcode and you must type `REMOVE ALL`. A 0600 copy of the encrypted vault is saved first, and nothing is removed if that copy fails. Settings, unique keys and history stay unless you tick them.
- **Paste keys.** **Vault → Paste keys** takes a pasted `.env`, JSON, notes or a list. The box shows the formats it understands as ghost text. You review and name what it finds (keys, OAuth tokens and cloud credentials) before anything is saved. Fields that only describe a key (`GITHUB_TOKEN_LABEL`, `*_NAME`, `*_DESCRIPTION`, `*_SCOPES`, `*_EXPIRY`…, and camelCase ones in notes such as `apiKeyLabel` or `tokenScopes`) are never imported as keys, while names that merely contain host, model, port or base (`HOSTINGER_API_TOKEN`, `MODELGO_API_KEY`) are. Discord bot tokens go to Tokens by their value shape, whatever they are called.
- **Fallback chain from saved keys only.** **Universal Key → Fallback chain → Add from saved keys** lists only providers you already have keys for, grouped by provider with each key's name, masked value and health. Tick one key, several, or **Select all** for a provider. Reorder by dragging or with ↑ ↓, pick a model per entry, or remove. There is no manual key or base-URL entry; new keys come in through **Add key** / **Paste keys**. Chain entries whose key was deleted are dropped at startup and flagged once. Smart-routing overrides are picked the same way. Over MCP, `set_fallback_chain` only accepts saved key ids (or exact names) and `set_model_routes` only providers with a saved key.
- **Automatic switching when a key runs out.** Out of credits, tokens or quota (402; 429 `insufficient_quota`; 403 billing errors; bodies like "credit balance is too low" or "Insufficient Balance", even on a 400) moves the same request to the next key in the chain, across providers. The empty key is marked **no credits** and parked for 10 minutes (or the provider's `retry-after`), so later requests go straight to the next key until it comes back.
- **Universal-key fallback.** 401/402/403/429/5xx/network errors (and streams that fail or open with an error event before the first byte) fall through to the next key in the same request. Rate-limited keys cool down using `retry-after` / `x-ratelimit-reset*` and are retried after. Bad requests (400/404/405/422) don't bench the key, but the gateway still tries the next key; if every key fails, the client gets the last provider's error.
- **Load spreading (opt-in).** Prefers the key with the most rate limit left, from `x-ratelimit-remaining-*` headers. A key with under 5% left always drops behind.
- **Model picker.** **Models** next to each chain entry lists that key's models from the provider's `/models`.
- **Connect an agent.** Ready snippets for Claude Code, Codex CLI, Cursor, Hermes, OpenCode, Aider, Continue, Cline and any `/v1` chat client. They show the key masked; **Copy** fills the real key in through the main process. The base-URL picker autodetects `127.0.0.1`, your LAN and your Tailscale addresses.
- **Network & Tailscale access (opt-in, off by default; Settings → Tailscale Settings).** Bind the gateway to chosen LAN or Tailscale (100.64.0.0/10) addresses so a VM or another machine can use it. Remote callers need the separate **network access key** (the universal key is refused off-Mac). Host must be a bound address or your MagicDNS name, and browser Origins are refused. **The network key can use every key in your chain, with no budget**; give other machines a unique key with a budget where you can. Tailscale addresses are the default; plain LAN addresses (unencrypted HTTP) need an explicit opt-in.
- **Phone dashboard.** With network access on and a passcode set, `http://<tailscale-ip>:8790/ui` is a mobile web app (Add to Home Screen works): health, gateway status and log, broken keys, agent snippets, run a health check, toggle chain entries and Paste keys. Secrets are always masked there. Copying the network key needs the passcode again; the universal key is never available remotely. Sessions only work from the address that logged in. A QR code is generated on the Mac.
- **Cloud & storage credentials.** AWS S3, Cloudflare R2, Cloudflare API tokens, Backblaze B2, DigitalOcean Spaces, Wasabi and any S3-compatible store (MinIO etc.): access key ID, secret, account ID, region, endpoint and bucket, each copyable on its own, plus AWS CLI, rclone and env-var snippets. The importer groups `AWS_ACCESS_KEY_ID` + secret (and similar) into one credential, from `.env` lines or from CSV/table rows. Cloudflare R2 keys (`*_R2_*`, or rows like "Cloudflare R2 access key ID") become their own R2 credential, borrow `CLOUDFLARE_ACCOUNT_ID` for the endpoint, and leave a general `CLOUDFLARE_API_TOKEN` as its own Cloudflare credential. They are never part of the LLM chain. Over MCP, `list_cloud_credentials` is masked and `get_cloud_credential` follows the same approval gate as `get_secret`.
- **OAuth tokens.** **Vault → Tokens** keeps access and refresh tokens (for example a Claude Code login token) with their expiry, scopes and optional client ID and secret, encrypted with everything else. They are never used by the universal key or the fallback chain and are never sent anywhere. Add one by hand, or paste a line named like `CLAUDE_CODE_OAUTH_TOKEN=…` (any name containing `OAUTH`, or an Anthropic `sk-ant-oat…` token) and it lands here instead of in your API keys. Secret fields copy to the clipboard after the unlock check, and tokens are included in exports, backups, the key register (names and expiry only) and Remove all data.
- **Passphrase backup and restore.** **Settings → Recovery backup** writes an encrypted file (scrypt + AES-256-GCM) to iCloud Drive by default. Restore merges or replaces.
- **Profiles.** One install, several people (or work/personal). Each profile has its own encrypted vault, keys, notes, settings, theme, universal key, unique keys, audit log, Keychain item and lock. Switch from the top of the sidebar; switching locks the profile you leave. Manage profiles in **Settings → Profiles**. See [Profiles](#profiles).
- **Vault passphrase (opt-in).** Encrypts the vault's data key in the Keychain with a passphrase (scrypt + AES-256-GCM), so a script or agent that merely reads the Keychain can't open your vault. You enter it once each time the app starts; until then the gateway, timers and every key stay sealed. `vault.enc` itself isn't re-encrypted. The CLI prompts for it (hidden) or reads `INFINITYKEYS_PASSPHRASE`; the MCP server needs the variable, or reports that the vault is sealed. Turning it on or off needs Touch ID, changing it needs the old one, and there are 5 tries per 5 minutes. **Make a Recovery Backup first**: if you forget the passphrase, only the backup can restore your keys.
- **Auto-lock, Touch ID and app passcode.** Hide the vault after N idle minutes or on sleep; optionally ask for Touch ID before showing or copying a secret. While locked, the app refuses every change, shows nothing from the vault, and denies agent approval requests; the phone dashboard is unavailable too. With any lock set up (passcode, Touch ID or auto-lock) the app also **opens** locked, and an app passcode is asked before revealing or copying even if the Touch ID setting is off. Turning security down always asks for Touch ID, or an app passcode on Macs without Touch ID. The gateway keeps serving while locked, and the MCP server and CLI are not affected by the lock. Every passcode, passphrase and password field in Settings has a **Show** button, so you can check what you typed before saving it.
- **Menu-bar tray** with gateway status, broken-key count, check all, copy universal key and lock now.
- **Clipboard watcher (opt-in).** Offers to save a newly copied API key; nothing is saved without your click.
- **Git pre-commit hook.** **Settings → Git pre-commit hook** installs a hook that blocks commits containing API keys (`infinitykeys precommit`).
- **Usage and quota tracking.** The gateway counts tokens on every request, including streams, and estimates cost per key, provider, model and agent. Set daily and monthly dollar caps for all keys or per key. You get a warning notification first. When a cap is hit, the gateway either uses free-tier keys only or blocks paid requests. See **Usage**.
- **Unique keys.** Mint extra `ik-…` keys, one per agent, each with a label, allowed providers and models, a budget, an expiry, and a Revoke button. The gateway enforces them, and the universal key keeps working. Only a SHA-256 hash is stored, so each key is shown once. See **Unique Keys**.
- **Leak scanner.** Scans `~/Projects` plus folders you add (remembered), optionally your Obsidian iCloud vaults, and optionally git history. Home-folder dotfiles are scanned only if you add them. It looks for known key formats and for any value that matches a key in your vault (compared by hash). Results show the file and line with the value masked, plus an Import action. It never edits, moves or deletes your files. See **Leak Scan**.
- **Expiry and rotation reminders.** Each key can have an expiry date and a rotate-every-N-days interval. You get a Mac notification before a key is due, with one click to the provider's key page. See the Vault page and **Edit → Rotation**.
- **Smart routing.** Send `ik:free`, `ik:cheap`, `ik:fast` or `ik:best` as the model, and the gateway picks a healthy key and model, free tiers first. `ik:fast` and `ik:best` are simple name-based heuristics and will go stale; override them when they do. You can edit each alias under **Universal Key → Smart routing**.
- **Response cache (opt-in).** Identical non-streaming requests can be answered from a local cache with a TTL and a size limit. A client opts out per request with `Cache-Control: no-store` or `x-infinitykeys-cache: off`. Entries are encrypted on disk with the vault key. The hit rate is shown on **Usage**.
- **Approval gate for agents.** `get_secret` has three modes: off, **ask** (the default) and on. In ask mode, each request opens an Allow / Deny dialog on your Mac, and no answer within 60 seconds counts as a deny. Agent writes to the vault (new keys, imports, chain or route changes, new unique keys) need the same dialog unless the mode is "on". Dialogs are rate-limited.
- **Audit trail.** An append-only local log of which agent or unique key used which provider and key, when, the tokens, the estimated cost and the status, plus every raw-secret request. It never contains secrets. It rotates at 5 MB and can be searched in **Keys Audit** and over MCP.
- **Alert webhook (optional).** Discord, Telegram or any https endpoint gets a short message when every key fails, a usage cap is hit or a key stops working. Names and states only, never a secret.

> **Unique keys and the network access key** may only send chat, completion, response, embedding and message requests, as plain JSON. Other provider endpoints (files, fine-tuning, images, audio) need the universal key on the Mac.

## Run

Clone this repository, then install and run:

```bash
npm ci && npm start
```

Run the tests with `npm test` (fake keys only; a temp home and file keystore, never your Keychain). Build a Mac app with `npm run dist` (output in `dist/`). Builds are unsigned, so macOS may say the app is damaged or from an unidentified developer. After copying it to `/Applications`, either right-click the app and choose **Open** the first time, or run `xattr -dr com.apple.quarantine /Applications/InfinityKeys.app` once. Signing and notarization are on the roadmap. Auto-update is off and never runs on an unsigned build.

A second, fully separate copy ("InfinityKeys (Testing)": own data folder, Keychain item, port and app state) can run beside the main app for trying things out. `scripts/make-testing-app.sh` builds it from a local build; it is driven by the environment variables `INFINITYKEYS_HOME`, `INFINITYKEYS_KEYCHAIN_SERVICE`, `INFINITYKEYS_GATEWAY_PORT` and `INFINITYKEYS_USER_DATA`.

### Now on Windows and Linux

https://github.com/user-attachments/assets/51a73109-e0da-4495-97c2-5a6f71c16b9e

<p align="center">A 0:45 look at the Windows build, recorded on Windows 11 Arm64: the installer, the vault, the gateway answering from PowerShell, and Tailscale settings. Linux gets AppImage and .deb packages for x64 and Arm64. Every key shown is fake. <a href="https://github.com/jacobcowanr/InfinityKeys/releases/tag/v0.3.3">Download them from the v0.3.3 release</a>.</p>

## Universal key

| Client | Settings |
|---|---|
| Any `/v1` chat SDK or agent (the env var names are just the convention these tools read) | `OPENAI_BASE_URL=http://127.0.0.1:8790/v1`, `OPENAI_API_KEY=<universal key>`, model `auto` |
| Claude Code (Anthropic keys, with fallback across all stored Anthropic keys) | `ANTHROPIC_BASE_URL=http://127.0.0.1:8790/anthropic ANTHROPIC_AUTH_TOKEN=<universal key> claude` |
| Hermes Agent | `hermes chat --provider custom --base-url http://127.0.0.1:8790/v1 --api-key <universal key> -m auto`, or the `model:` block shown under **Connect an agent** |
| Another machine / VM | Turn on network access in **Settings → Tailscale Settings**, use `http://<lan-or-tailscale-ip>:8790/v1` with the **network access key** |
| One agent with limits | Use a **unique key** from **Unique Keys** instead of the universal key |

- Copy the universal key from **Universal Key** in the app.
- The `/v1` route uses the chain order and each entry's model. Any `/v1/*` POST (chat, embeddings, and so on) is forwarded.
- Every response carries `x-infinitykeys-key`, `x-infinitykeys-provider` and `x-infinitykeys-attempts` headers, so you can see which key served it.
- With the app closed, run the gateway headless: `node src/cli/infinitykeys.js gateway`. The headless gateway has no approval dialog, so `get_secret` in ask mode is denied while only the CLI gateway runs.

### Proof: one key, a real agent, a dead key

https://github.com/user-attachments/assets/8c8f3964-a2ce-4b0d-bd94-8e690dba1e51

<p align="center">A 1:12 recording, captioned step by step. OpenCode gets only the <code>ik-</code> key, and a revoked Groq key sits first in the fallback chain. The 401 never reaches OpenCode: the gateway serves the same request from the next real free-tier provider, marks the dead key Invalid, and the next request skips it. Every key is blanked. <a href="https://infinitykeys.app/how-it-works#walkthrough">Watch it on infinitykeys.app</a>, with every step, message and failure rule taken apart beside it.</p>

## Usage, caps and unique keys

- **Where the numbers come from.** Tokens are read from each provider response: the `usage` field in JSON, OpenAI and Groq stream usage chunks, and Anthropic `message_start` / `message_delta` events. If a stream has no usage data, tokens are estimated at about 4 characters per token and marked `est.` in the audit trail.
- **Cost is an estimate.** It uses `data/pricing.json`, approximate list prices in USD per 1M tokens. Providers on a free tier (Groq, Gemini AI Studio, Cerebras and others) and OpenRouter `:free` models count as $0. Models with no known price count as $0 and are labelled *unpriced*. Override prices under **Usage → Price overrides**, for example `{"gpt-5": {"in": 1.25, "out": 10}}` or `{"openrouter/anthropic/claude": {"in": 3, "out": 15}}`.
- **Caps.** Daily and monthly limits apply to all keys or to single keys, and 0 means no cap. A warning goes out at the "warn at" percentage, and another when the cap is reached. When the all-keys cap is hit, **Use free-tier keys only** keeps agents running on $0 keys, and **Block requests** returns HTTP 429 (`infinitykeys_cap`). A key over its own cap is skipped.
- **Unique keys.** Each one can be limited to providers (for example `groq, google`) and models (exact names, or a prefix with `*`, such as `llama-3.3*`). Each can also have a daily, monthly or total budget (HTTP 429 `infinitykeys_budget` when used up) and an expiry date. Revoked or expired keys get HTTP 401. Agent keys can't read gateway stats or request secret approvals.

## Smart routing

| Alias | Picks |
|---|---|
| `ik:free` | Only keys whose provider or model costs $0 |
| `ik:cheap` | Lowest estimated price first (free tiers first) |
| `ik:fast` | Free tiers first, then providers known for low latency (Groq, Cerebras, SambaNova, Gemini…). A name-list heuristic |
| `ik:best` | Model names on a short "strong models" list first (Opus, GPT-5, o3, Gemini 2.5 Pro, Sonnet…). A name-list heuristic that goes stale; free tiers win ties |

- Chain keys come first, in chain order, followed by your other chain-ready keys. Each key uses its chain model or its provider's default model.
- To override an alias, list entries such as `groq/llama-3.3-70b-versatile, google/gemini-2.5-flash` in **Universal Key → Smart routing**, or call `set_model_routes`.
- On the Anthropic route, `ik:cheap` and `ik:fast` map to `claude-haiku-4-5` and `ik:best` maps to `claude-opus-4-1`. Override these with an `anthropic/<model>` entry.

## What shared keys and web pages can do

- **Unique keys and the network access key** reach only keys in your fallback chain. For a key outside it (including `/anthropic` and `ik:` aliases), put that key in the chain or limit the unique key to its provider.
- They are not told your key names, and get only content-type and rate-limit headers from the provider.
- **Budgets and parallel requests:** while one request is running, another is accepted only if both worst cases fit the budget. A request with no `max_tokens` therefore runs alone; others get 429 with `Retry-After`.
- **Browser pages**, including other apps on `localhost`, can't call the gateway. Call it from a server or an app, not from page script.
- `/health` answers `{ok, name}`; send the universal key for the profile and counters.

## Response cache

- The cache is off by default. Turn it on under **Usage → Response cache**, or with `configure_cache`.
- Only POST requests with the same JSON body, path and agent are reused. Streaming responses and successful non-200 responses are never cached.
- To skip the cache for one request, send `Cache-Control: no-store` or `no-cache`, send `x-infinitykeys-cache: off`, or put `"cache": false` in the body.
- Entries live in `~/.infinitykeys/cache/`. They expire after the TTL (default 1 hour), and the oldest are evicted past the size limit (default 50 MB). Cached answers cost $0 and show `x-infinitykeys-cache: hit`.

## Leak scanner

Leak Scan is a tab on the **Vault** page (Vault → Leak Scan), and in the Cmd+K palette as "Vault › Leak Scan".


- **What it reads.** Text files up to 1 MB. It skips `node_modules`, `.git` internals, build output, `Library`, `.obsidian` and binary files. "Dotfiles only" roots read just the hidden files at the top of a folder.
- **Git history.** When turned on, it reads the added lines in the last 300 commits of each repo it finds.
- **What it reports.** Known key formats are tagged *not in vault*. Values whose SHA-256 matches a stored key are tagged *copy of <key name>*, even when the format is unknown. Values are always masked.
- **Import.** Importing copies a key into the vault. Your files are never changed, so remove the key from the file yourself.
- **From a terminal:** `node src/cli/infinitykeys.js scan [paths…] [--git]`.

## Export and import keys

Settings → **Export & Import Keys**.

- **Encrypted export (recommended).** One JSON file, `InfinityKeys-YYYY-MM-DD.ikexport.json`. The header is readable (`format: "infinitykeys-export"`, `version`, `exportedAt`, `app`, `counts`, `kdf: { name: "scrypt", N, r, p, salt }`, `cipher: { name: "aes-256-gcm", iv, tag }`); the key list is encrypted with a password you choose (scrypt N=2^17 → AES-256-GCM, header bound as AAD). Import it on any Mac with the same password.
- **Payload.** `{ format, version, exportedAt, app, keys: [{ provider, name, label, note, tags, envVar, value, baseUrl, createdAt, expiresAt, rotateEveryDays, purpose, environment, issuedAt, lifecycle, keyPageUrl }], credentials: [...] }`. `envVar` is a unique `NAME_API_KEY`-style name for each key; the register fields are optional and older files without them still import.
- **Unencrypted export.** Plain JSON (same payload, in the clear) or a `.env` file (`NAME=value`, notes as comments). Behind a warning, typing `EXPORT`, and Touch ID when the Mac has it.
- Every export uses a native save dialog, is written with mode 600 and gets a `keys_exported` audit entry. Imports skip keys you already have and log `keys_imported`.

## Key register

Each key also carries register details, under **Edit → Register**:

| Field | Meaning |
|---|---|
| **Register number** | `K-001`, `K-002` … stable and never reused |
| **Purpose** | Which app or agent uses it |
| **Environment** | personal / school / work / prod / test, or your own word |
| **Issued on** | The date the provider issued it |
| **Status** | Its lifecycle: **active**, **superseded** or **revoked** |
| **Replaced by** | Another key, usually the one that superseded it |

Status is separate from health. A **superseded** or **revoked** key leaves the fallback chain. The gateway never uses it, it isn't health-checked or reminded about, it never shows under "Keys to swap", and `infinitykeys env` leaves it out. Set it back to active to use it again.

**Settings → Export & Import Keys → Export key register…** writes a Markdown register with one row per key. Its columns are register number, name, provider, purpose, environment, access (chain position or `/anthropic`, plus which unique keys can reach it), where it's stored, created / expires / rotate-by dates, the provider's key page, status, replaced-by, last health and the first line of the notes.

The register is **metadata only**: no key value, not even a masked one. It's written with mode 600 and audited as `register_exported`. The same table is available from the MCP `key_register` tool and from `infinitykeys register [file]`.

## Audit trail

- The log is `~/.infinitykeys/audit.jsonl`, append-only and owner-readable only. When it passes 5 MB it moves to `audit.1.jsonl`, and one older file is kept.
- Events: `request` (agent, key, provider, model, tokens, estimated cost, status, attempts, cached), `blocked` (cap, budget, scope, revoked or expired key), `secret_access` (approved or denied, with the mode), and `scoped_key_created` / `scoped_key_revoked`.
- Fields that look like secrets are dropped, and secret-looking strings are redacted before anything is written.

## MCP

The app's **Agents & MCP** page has a copy-paste command. From source:

```bash
claude mcp add infinitykeys --scope user -- node /path/to/InfinityKeys/src/mcp/server.js
# a specific profile:
claude mcp add infinitykeys-work --scope user -- node /path/to/InfinityKeys/src/mcp/server.js --profile Work
```

Each MCP server serves one profile for its whole run: `--profile <name or id>`, else `INFINITYKEYS_PROFILE`, else the profile that was active in the app when the agent started it. Approval dialogs and the gateway belong to the profile that's active in the app, so a server for another profile can read its own vault but its approval requests are refused until that profile is active.

Tools (28, plus one opt-in):

- **Keys:** `list_keys` (with register number, status, purpose and environment; filter by `lifecycle`), `key_register` (the metadata-only register as Markdown), `add_key`, `check_key`, `check_all_keys`, `import_keys_from_text`, `get_secret`, `list_cloud_credentials`, `get_cloud_credential`. `import_keys_from_file` (reads any local file) is only registered when the server runs with `INFINITYKEYS_MCP_FILE_IMPORT=1`.
- **Universal key and routing:** `get_universal_endpoint`, `get_fallback_chain`, `set_fallback_chain`, `get_model_routes`, `set_model_routes`.
- **Health and activity:** `health_report`, `gateway_activity`, `list_free_providers`.
- **Usage:** `usage_summary`. Caps can be read here but only changed in the app.
- **Unique keys:** `list_scoped_keys`, `create_scoped_key`, `revoke_scoped_key`.
- **Leaks:** `scan_for_leaks`, `import_leaked_key`.
- **Rotation:** `key_reminders`, `set_key_rotation`.
- **Cache:** `cache_stats`, `configure_cache`.
- **Audit:** `search_audit`.

`get_secret` defaults to **ask**: each request needs your click in the InfinityKeys app, and no answer within 60 seconds is a deny. Set it to off or on in **Agents & MCP**. In ask and off modes, `add_key`, non-dry-run imports, `import_leaked_key`, `set_fallback_chain`, `set_model_routes` and `create_scoped_key` also need your click. `get_universal_endpoint` returns the URLs only, never the universal key: put the key in the agent's own config, or give it a unique key. Agents can't change the mode or the usage caps over MCP.

- `add_key` with `addToChain` saves any key but only adds it to the fallback chain if it can serve chat requests (the same rule as `set_fallback_chain`); the reply says when it was left out and why.
- `import_keys_from_text` and `import_keys_from_file` group cloud variables (Cloudflare R2, AWS S3 and similar) into one cloud credential, as an import in the app does.
- `import_leaked_key` takes a single file and refuses a folder.

**The honest boundary:** these controls hold for an agent that only uses the MCP tools and the gateway. An agent that can run shell commands as you can read the Keychain item and decrypt the vault directly (see [Security model](#security-model)).

## CLI

```bash
node src/cli/infinitykeys.js check        # health-check every key
node src/cli/infinitykeys.js health       # JSON health report
node src/cli/infinitykeys.js usage month  # token and spend summary (today | month | all)
node src/cli/infinitykeys.js scan --git   # leak scan of the default folders, plus git history
node src/cli/infinitykeys.js reminders    # keys due to expire or rotate
node src/cli/infinitykeys.js monitor      # run the Agent Monitor once (the agent picked in the app)
node src/cli/infinitykeys.js precommit    # scan staged git changes for keys (used by the hook)
node src/cli/infinitykeys.js mcp-config   # print MCP setup snippets
node src/cli/infinitykeys.js profiles     # list profiles (* = the one this command uses)
node src/cli/infinitykeys.js --profile Work list   # any command, for another profile (or INFINITYKEYS_PROFILE=…)
node src/cli/infinitykeys.js list         # K-number, health, status (superseded / revoked) and purpose for each key
node src/cli/infinitykeys.js register ~/Documents/register.md   # metadata-only key register (Markdown, mode 600); no file = print it
node src/cli/infinitykeys.js env ~/secure/ik.env   # write NAME=value for every active key (mode 600); needs an explicit path outside any git repo
```

## Provider data

- `data/providers.json` is built by `npm run providers:sync`.
- Providers from the freellmapi list are labelled **unverified third party** in the app and over MCP. Some are small resellers or proxies; your prompts and key pass through them.
- It combines curated providers that have health-check definitions (`scripts/curated-providers.json`) with the free-tier long tail from a local clone of [freellmapi](https://github.com/tashfeenahmed/freellmapi) (MIT).
- Free tiers change often, so confirm terms on each provider's site.
- To auto-update the list, host a `providers.json` with the same shape and put its https URL in **Settings → Provider list feed**.

## Notes and limits

- **Auto-update needs a signed build.** It is off by default and never runs on a build that isn't Developer ID signed and notarized. A publisher can configure a GitHub Releases feed in `build.publish` once signed releases exist.
- **Some providers can't be health-checked.** A few (most of the freellmapi long tail) have no check definition and show `unchecked`. Add a custom check URL per key under **Edit → Advanced**.
- **The Brave Search check uses one query** from your monthly quota.
- **Each monitor run is one model call** with the agent you picked (it counts against that subscription or key), so scheduled runs are off by default. The snapshot (key names, providers, chain layout, error text, usage totals) goes to that model's company; it never contains a secret.
- **Cursor can't use `127.0.0.1`.** Cursor's custom base URL is called from Cursor's servers, so it needs a public tunnel; use the MCP server in Cursor instead.
- **Spend numbers are estimates.** They come from approximate list prices and, for streams without usage data, from text length. They won't match a provider's invoice to the cent. Check the provider's billing page for real charges.
- **Everything is local by default.** The gateway binds to `127.0.0.1` unless you turn on network access, and the logs never contain secrets. Network mode is plain HTTP; use it on Tailscale (encrypted) or a trusted LAN only.
- **Not done yet:** code signing / notarization, a Keychain item bound to the app (with the MCP server and CLI asking the app over a local socket), a gateway request playground, vault tag filters and bulk actions, MCP over HTTP/SSE, an optional global hotkey, `.bak` rotation of `vault.enc`, and automatic key rotation at providers.

## Profiles

- **Where:** the data root is `~/.infinitykeys`. `profiles.json` there lists the profiles (ids, names, key counts, whether a passcode is set; never a secret). The **Default** profile is the original single-vault layout in the root itself, so upgrading moves nothing and the existing Keychain item keeps working. Every other profile lives in `~/.infinitykeys/profiles/<id>/` and has its own Keychain item (account `infinitykeys-data-key.<id>`).
- **Switching** (sidebar, lock screen or Settings → Profiles) locks the current profile, drops anything scanned in memory, and restarts the gateway and phone dashboard on the new profile's vault and settings. The new profile opens locked. With more than one profile the app starts locked, and the lock screen is the profile picker.
- **Gateway:** serves the active profile. Each profile's universal key, network key and unique keys only work while that profile is active, and only draw on that profile's keys.
- **Lock:** Touch ID belongs to the Mac, not to a person. So once there are several profiles, a profile with an app passcode unlocks **only** with its passcode. Without a passcode, Touch ID (or nothing, on a Mac without Touch ID) unlocks it. Set a passcode in each profile when several people share this Mac.
- **Delete** needs you to type the profile's name, Touch ID or the current profile's passcode, and the deleted profile's own passcode if it has one. The folder is moved to `~/.infinitykeys/deleted-profiles/` (recoverable by hand) and its Keychain item is left in place. The Default profile and the active profile can't be deleted.
- **What profiles are not:** a security boundary against someone who can run commands as your macOS user. They can read every profile's Keychain item (see [Security model](#security-model)). For real separation between people, use separate macOS user accounts.

## Security model

- **What's protected:** a copied `vault.enc` is useless without the Keychain item. The renderer, the phone dashboard, network callers and MCP-only agents never get raw secrets or the universal key unless you allow it; vault writes by agents need your click; the lock refuses changes; security can't be turned down without Touch ID or the app passcode.
- **What isn't (unless you turn on the vault passphrase):** the Keychain item is created with `/usr/bin/security` and is not bound to InfinityKeys, so **any process running as you, including an AI agent with a shell, can read every key**. **Settings → Security → Vault passphrase** (opt-in) fixes that for data at rest: the key in the Keychain becomes ciphertext, and you type the passphrase once when the app starts. Its limits (the CLI/MCP need the passphrase too, a live unlocked app holds the key in memory, a forgotten passphrase is only recoverable from a Recovery Backup) are in [SECURITY.md](SECURITY.md). The network access key can spend every key in the chain. Plain-LAN network mode is unencrypted HTTP. Builds are unsigned and `asar` is off.
- Full threat model: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md).

## Author and license

InfinityKeys is designed, built and maintained by [Jacob Cowan](https://github.com/jacobcowanr). It is released under the [MIT License](LICENSE): free to use, change and share, with the copyright notice kept. Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
