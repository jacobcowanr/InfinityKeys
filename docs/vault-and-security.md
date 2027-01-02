# Vault and security

[← InfinityKeys](../README.md) · [All guides](index.md)

## Features & architecture details

- **Smart Import & Key Repair:** Drag-and-drop `.env`, JSON, YAML, CSV/TSV, shell scripts, PDFs, Word/PowerPoint/ODF, Excel, zip archives, or screenshots (on-device OCR on macOS). Automatically strips quotes, `Bearer `, `export `, line wraps, and zero-width characters.
- **Key swap and repair:** Broken or out-of-credit keys link directly to the provider's key page and watch your clipboard (only while the Replace box is open) to save and re-verify the new key.
- **Provider catalog & cloud credentials:** Browse free-tier signup references (`data/providers.json`) and store cloud credentials (R2, B2, S3, GCS, Supabase, etc. in `data/storage.json`). Availability, quotas, and charges are determined by each provider.
- **Team and agent access:** Manage named team-member and per-agent keys from one desktop vault. Scope and revoke access without handing out raw provider credentials.
- **Agent Monitor:** Hands a secret-free snapshot (health, chain, gateway log, usage, reminders) to the universal key, a saved API key, or a local CLI subscription (`claude -p`, `codex exec`, `hermes`, `grok`).
- **Network & Phone Dashboard:** Optional Tailscale/LAN binding (`Settings → Tailscale Settings`) serves a mobile dashboard at `http://<tailscale-ip>:8790/ui` with QR pairing.
- **16 WCAG-AA Themes:** Includes System default, Light, Dark, Steel, Dark & Red, Modern Galaxy, Pro Terminal, Colorblind (Okabe-Ito + shape/pattern cues), Cotton Candy, Lagoon, Matcha, Blue Hour, Daybreak, Graphite, Onyx, and California Coast.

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
  For a device change, open **Settings → Recovery Backup** and choose **Restore on a new device** in an empty profile. This needs the saved `.ikbackup` file and its backup passphrase, not your old device. Your keys, stored credentials and fallback order come over. Device unlock, gateway access keys and other settings do not. Set up unlock again and review routing and spend limits before reconnecting your clients with the new Universal Key.
- **Profiles:** Multiple isolated vaults under `~/.infinitykeys/profiles/<id>/`, each with its own keystore entry, theme, gateway state, and lock.
- **ChatGPT sign-in:** If you choose **Continue with ChatGPT**, its sign-in tokens are kept in the encrypted vault and sent only to OpenAI (`auth.openai.com` and `api.openai.com`). They never reach the app's pages, logs, backups, exports, the gateway, MCP or the CLI. Signing out deletes them and asks OpenAI to cancel them; **Remove all** does the same first. Deleting a whole profile deletes its tokens without telling OpenAI, so sign out before you do that. [How it works](agent-workspace.md#your-chatgpt-plan).
- **Audit Trail:** Append-only `~/.infinitykeys/audit.jsonl` (mode `600`, rotates at 5 MB) with secret redaction. Remote connection entries go to `audit-remote.jsonl`, which rotates on its own, so a busy connection cannot push local key-use entries out.

</details>

## Security model

- **Automated testing:** This repository has automated tests for the desktop app. The [ARTEX record](https://infinitykeys.app/security#artex) covers a signed-out website check, not the desktop app. It is not an independent audit.
- **Protected:** `vault.enc` is encrypted with `AES-256-GCM`; the data key is stored in the macOS Keychain, protected by Windows DPAPI, or stored in an owner-only file on Linux. Desktop MCP raw secret reads follow the profile’s Off, Ask, or On setting and are not needed for normal gateway routing. Vault writes by agents require a click in **ask** mode. Touch ID, Windows Hello, or your app passcode can protect sensitive app actions as supported by your platform. Windows Hello is an app lock, not encryption of the vault key.
- **Honest boundary:** Without the optional **Vault passphrase** (`Settings → Security → Vault passphrase`), any process running under your OS user (including an AI agent with shell access) can read your keystore entry and decrypt `vault.enc`. Enabling the vault passphrase encrypts the stored data key with `scrypt` + `AES-256-GCM` at rest. Plain-LAN network mode uses unencrypted HTTP—prefer Tailscale.

Full threat model: **[SECURITY.md](../SECURITY.md)** · Release history: **[CHANGELOG.md](../CHANGELOG.md)**
