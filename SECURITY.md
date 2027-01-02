# InfinityKeys threat model

## Reporting vulnerabilities

Please report security issues privately with **Report a vulnerability** in the repository's Security tab (GitHub Security Advisories) rather than in a public issue. Include the InfinityKeys version, your operating system and version, and steps to reproduce. You can expect an initial response within a few days.

API-key vault for one computer. No cloud account, no telemetry of secrets. Remote connections are the only part that uses a server run by the developer, and they are off until you connect something (see **Remote connections** below).

**Platforms.** The desktop app runs on macOS (Apple Silicon), Windows and Linux. What protects the vault's data key differs:

| Platform | Where the data key is kept | What else can read it |
|---|---|---|
| macOS | Login Keychain item (see **Keychain** below) | Any process running as you while the keychain is unlocked |
| Windows | Windows DPAPI-protected (user scope) inside the `master.key` file in `%USERPROFILE%\.infinitykeys` (see **Windows key protection** below) | Anything running as you: DPAPI scopes to your Windows user account, not to InfinityKeys, so malware running as you can still decrypt it |
| Linux | `master.key` file in `~/.infinitykeys`, mode `0600` | Anything running as you |

On every platform the **vault passphrase** (below) wraps the data key, so the stored key alone no longer opens the vault. Most sections below name macOS features (Touch ID, the Keychain, Gatekeeper). Where a section says "Mac", read "this computer" for Windows and Linux, unless it names a macOS-only feature.

**What this document covers:** the desktop app, its local gateway, the CLI and the MCP server in this repository. **Not covered:** the website at infinitykeys.app (a separate code base and backend), and any agent or provider you connect.

**Before you add keys, know the main limit:** the app lock with Touch ID, Windows Hello, or an app passcode, and MCP approval dialogs, limit agents that use only the gateway or the MCP tools. They do **not** stop an agent that can run shell commands as you. Only the vault passphrase protects the key at rest from such an agent (see **Keychain** and **Vault passphrase**).

## Assets

- Provider API keys and cloud credentials (the vault)
- ChatGPT sign-in tokens, if the owner signs in (kept in the vault, sent only to OpenAI)
- The 32-byte vault data key (macOS Keychain item `InfinityKeys Vault` / `infinitykeys-data-key`; Windows DPAPI-protected inside `master.key`; a `0600` file on Linux)
- The universal gateway key and optional network access key
- Clipboard copies of secrets
- Gateway and MCP request traffic (prompts, not provider secrets)
- The profile's signing key for remote connections (kept in the vault, never sent)

## Trust boundary

Everything running as your macOS user can, in the end, read the vault (see **Keychain** below). Inside that, the renderer, the remote `/ui`, MCP agents and network callers are **not** given raw secrets or the universal key unless you allow it.

| Surface | Trust | Controls |
|---|---|---|
| Main process | Trusted | Holds secrets, talks to providers, reads the clipboard |
| Renderer | Untrusted | Gets masked keys only; CSP `connect-src 'none'`; no raw clipboard read; Chromium permissions denied; IPC only from the desktop window’s main frame; every IPC call is refused while locked except a few reads |
| MCP stdio | Semi-trusted | `get_secret` is off / ask / on. Vault writes (`add_key`, real imports, chain and route changes, `create_scoped_key`, `import_leaked_key`) need the same Allow/Deny dialog unless the mode is "on". The universal key is never returned. Arbitrary file reads (`import_keys_from_file`) are off unless `INFINITYKEYS_MCP_FILE_IMPORT=1`. Approval dialogs are rate-limited |
| Gateway `:8790` | Semi-trusted | Universal key (this Mac only), network key, or unique key; Host and Origin checks (no web page but the gateway's own); `/health` counters need the universal key; approvals only as signed requests |
| Network key | Powerful | Spends every key in the chain with no budget. Prefer a unique key with a budget for other machines. Tailscale addresses by default; plain LAN only after an explicit opt-in |
| Remote `/ui` | Untrusted until passcode | scrypt N=2^17 passcode, HttpOnly SameSite=Strict cookie bound to the client IP, CSRF header, rate-limited login; never returns the universal key to a remote caller; read-only while the app is locked |
| Relay and remote connections | Untrusted | A fixed list of tools, checked in the app. No tool returns a secret, and pieces typed into a name are hidden as described under Calls below. View only by default; a fallback chain change needs Allow in the app every time. Refused while the app is locked, unless you allow view-only calls |
| Clipboard | Hostile after copy | Auto-clear (default 30s) on secret copy paths |

## Threats (STRIDE-ish)

**Spoofing.** A webpage must not call the gateway. Foreign `Host` headers and browser `Origin`s are refused. Remote UI needs a passcode and same-origin POSTs; a stolen session cookie does not work from another address.

**Tampering.** Vault writes take a lockfile (holding the writer's pid; it is only taken over when that process is gone), fsync a temp file and rename it atomically. `vault.enc` is AES-256-GCM. A truncated or swapped blob fails decrypt rather than loading garbage. Upstream fetches never follow redirects, so a 3xx can't replay a prompt to another host.

**Repudiation.** Audit log is append-only, never stores secrets, rotates at 5 MB. Agent write requests (approved or not) are logged as `agent_write`.

**Information disclosure.** Renderer never receives raw secrets except via explicit reveal/copy IPC after unlock. Leak scanner and import previews are masked. Clipboard auto-clear covers `keys:copy`, `universal:copy`, cloud secret fields and agent snippets. Secrets are never passed on a command line: the Keychain item is written through `security -i` on stdin, the Windows DPAPI helper gets its input on stdin (the PowerShell script itself is `-EncodedCommand`, so no key material is ever on a command line), and the monitor gives Hermes a key only through its environment. The Agent Monitor sends a secret-free snapshot (key names, providers, chain layout, key states, status codes, spend) to the model you pick, and **Preview what is sent** shows it first. Request paths, query strings and provider error messages are not in it. The gateway activity log keeps routes only (no query strings) and each failed attempt as a status code or a short error category. Plaintext exports (`.env`, plain JSON, `infinitykeys env`) are written to a new owner-only file that replaces the destination, even if a file was already there, and are refused inside a Git work tree.

**Denial of service.** Per-provider circuit breaker: 5xx and network failures mark `provider_down` and cool the key briefly so the chain moves on. Each upstream attempt has a short first-byte timeout (15 s for streams, 60 s otherwise) before failing over. Spend caps can block or fall back.

**Elevation.** Scoped `ik-` keys are stored as hashes. A unique key's budget is an **estimate** from InfinityKeys's price list, checked before every request (worst case when the request sets an output limit, otherwise its input cost), so a request without `max_tokens` can still end a little over it. It is not a provider-side cap; set one at the provider when you need a hard limit. Raw secret access defaults to **ask**. Lowering a security setting (Touch ID off, longer auto-lock or clipboard time, agent secret access up, network or remote dashboard on, passcode changes, auto-update on, provider feed change) always asks for Touch ID, or the app passcode on Macs without Touch ID, even when "Ask for Touch ID" is off.

## Lock and Touch ID

- Locking hides the vault in the app and refuses every IPC call except `state:get` (which then carries nothing from the vault), unlock and a few cosmetic reads. Agent approval requests are denied and the remote dashboard refuses login and reads. Any configured lock also applies at launch.
- The lock does **not** stop the gateway (agents keep working) and does not affect the MCP server or CLI, which are separate processes that open the vault themselves.
- On a Mac without Touch ID, set an **app passcode** (Settings → Security). It is then needed to unlock and to approve security changes. Without Touch ID and without a passcode, the lock checks nothing; the Settings page says so.
- On Windows 11, set an app passcode before enabling **Windows Hello**. In 0.3.6, Hello can unlock the app and confirm sensitive actions such as revealing/copying protected keys and changing security settings. The operating system verifies your PIN or biometric; InfinityKeys does not receive it. The app passcode remains a fallback. Hello protects access in the app, not the stored vault data key; enable the vault passphrase to protect that key at rest.

## Remote connections

In versions after 3.14.0, an agent on another service can ask this app for key names, health and usage through a relay the developer runs on Cloudflare. The app opens the connection out to the relay, so no port is opened on your computer. The app treats the relay as untrusted: whatever the relay says, the app decides.

- **Approving a connection.** You approve in the app, which shows the address access goes to. The name shown is chosen by the service and isn't verified. The app signs the exact request, address and access level with a key that stays in your vault. Only the browser that started the request can finish it, so a link someone sends you doesn't connect them.
- **Calls.** Only the published list in [docs/remote-tools.json](docs/remote-tools.json) can run. The app builds each answer from named fields, then hides any saved secret of 8 characters or more, any 12 characters in a row of one (punctuation included), and a shorter whole secret when it stands alone as a word, that someone typed into a name or environment. The shorter-secret rule never touches fixed values such as health states, dates, IDs or provider IDs. Web addresses count by their long parts only, so saved addresses don't blank out ordinary ones. Calls that reach the app are in the audit trail, except those over the call limit. The relay answers `connection_status` and refuses some calls by itself, so those aren't. A relay that sends too many messages is disconnected for at least a minute.
- **Changes.** The only change a connection can ask for is a new fallback chain order. The Allow window shows the whole new order and the full address that asked, and nothing changes without it. Your answer is in the audit trail. This doesn't depend on the agent secret access setting. With **View and ask**, a connection can also start a check of all keys, at most once every 5 minutes, without asking.
- **Lock.** While the app is locked, remote calls are refused, also one that was already running. **Answer view-only calls while locked** changes that for view-only tools, and turns off again when the last connection is removed. The relay can always say whether the app is online and locked.

**Limits.** This isn't end-to-end encrypted between the app and the service: the relay can read answers while it passes them on. Someone who took over the relay could read key names, health and usage of connected apps, start key checks and open approval windows, and show a false name or address while you connect something. They couldn't get a key or change a chain without your Allow. If someone sends you a request code and you approve it and give them the finish code, they are connected. Never share that code. See [PRIVACY.md](PRIVACY.md) for what the relay stores.

## Packaged app

The packaged app refuses to start with `--remote-debugging-port`, `--remote-debugging-pipe` or `--inspect*`, and the Electron fuses for `NODE_OPTIONS` and Node inspect arguments are off. **Limits:** `RunAsNode` stays on (agents start the MCP server that way), the sources are not in a signed archive, and the build has no Developer ID signature, so a program running as you can still modify the app. The vault passphrase protects a vault at rest; it does not defend against such a program once you unlock.

## Defensive release validation

Use a clean OS account or disposable VM with a new local vault, synthetic keys and sample documents. Do not mount a real home directory or expose a personal Keychain, provider credentials, clipboard, network shares or production systems. Keep runtime checks on loopback with mocked providers. If a model reviews code or a sanitized report, don't give it tool or host access.

Before distributing a new build, verify that the installed app starts, locked operations remain unavailable, user-approved actions still work, and a recovery backup restores on a new profile without carrying across the old gateway credentials or device authentication. Builds reject known vault, backup, environment and key filenames and scan text in the staged Resources directory for recognized credential formats. The release workflow also mounts each final macOS DMG read-only and scans the app’s Resources before uploading it. Reports include file, rule and line number, not matched values. The content scan does not examine binaries, nested archives or files over 8 MiB; results are not proof that an installer contains no secrets. Review skipped content as appropriate. Record the build hash, OS, checks run and untested surfaces. Treat this as developer verification, not an independent penetration test.

## Profiles

- Each profile has its own vault file, random data key and Keychain item (the Default profile keeps the original item name). A profile can't decrypt another profile's vault with its own key, and its universal, network and unique keys only work while it is the active profile.
- Profile ids are generated (`[a-z0-9-]`) and validated everywhere they become a path or a Keychain account name, so a profile name can't escape the data folder.
- `profiles.json` holds names, ids, key counts and a has-passcode flag. No secrets.
- Switching locks the current profile, clears in-memory scans that hold secrets, and restarts the gateway and remote dashboard (old dashboard sessions end).
- With several profiles, a profile's app passcode is required to unlock it (Touch ID alone is not enough, since anyone enrolled on the Mac could use it). Wrong-passcode limits are per profile and survive switching.
- **Limit:** profiles separate data inside the app. They are not a boundary against processes running as the same macOS user, which can read every profile's Keychain item (see below) — and on Windows, every profile's DPAPI-protected key file. Use separate OS accounts to separate people who don't trust each other.

## Keychain

**Limitation.** The data key is a generic password created with `/usr/bin/security`, so it is **not bound to the InfinityKeys app**. While your login keychain is unlocked, any process running as you (including AI agents that have a shell, such as Claude Code, Codex or Hermes) can read it with `security find-generic-password` and decrypt `~/.infinitykeys/vault.enc`. The `get_secret` modes, the approval dialogs and the app lock therefore protect against agents that only use the MCP tools or the gateway, **not** against code that runs shell commands as you.

What this means:
- A copy of `vault.enc` on its own (a backup, a synced folder) is useless without the Keychain item.
- Without a vault passphrase (below), anything that can run commands as your user can read every key.

### Vault passphrase (opt-in, closes the gap above for data at rest)

**Settings → Security → Vault passphrase** wraps the data key before it is stored. The Keychain (or key file) then holds only `scrypt(passphrase, N=2^17)` → AES-256-GCM **ciphertext**, so `security find-generic-password` alone returns nothing that opens the vault. The data key itself never changes, so `vault.enc` is not re-encrypted when you turn it on or off.

- **When you type it:** once each time the app starts (the profile opens sealed: no gateway, no timers, no keys or settings readable). After that the data key lives in the app's memory, so locking the screen doesn't ask again.
- **Everything inside the vault is protected too**, including the universal key and unique keys, because they are stored in `vault.enc`.
- **Attempts:** 5 wrong tries per 5 minutes, per profile. A wrong passphrase never creates a fresh key or orphans the vault. Turning it on or off needs Touch ID (or the app passcode); changing it needs the current one.
- **Safe writes:** the Keychain item is updated in place (`-U`), read back and compared, and the previous value is restored if anything fails.
- **If you forget it, nothing can recover the vault key.** Only a **Recovery Backup** (its own passphrase) can restore your keys. Make one before turning this on.
- **Choose a long passphrase** (four or more random words). An attacker who copies the wrapped blob can try guesses offline; scrypt slows them down but a short passphrase is still guessable.

**What it does not do:**
- While the app is running and unlocked, the data key is in its memory. This protects the key **at rest**; it is not a defence against a fully compromised, live session as you.
- The CLI and MCP server are separate processes and need the passphrase too (`INFINITYKEYS_PASSPHRASE`, or a hidden prompt for the CLI). **For an MCP server the variable sits in the agent host's config, where that agent can read it**, so it protects against *other* processes, not against the agent you gave it to. Leaving the MCP server sealed (its tools then say so) is the strict choice.
- It doesn't make the app a security boundary against code that can attach to or inject into the running app.

## Windows key protection

Since 0.3.13 the data key is stored **Windows DPAPI-protected** (user scope) inside `%USERPROFILE%\.infinitykeys\master.key` as a one-line JSON envelope (`{"dpapi":true,"v":1,"data":"…"}`). DPAPI is reached through PowerShell's `ProtectedData`, so the app, the CLI and the MCP server all use the same storage (Electron's `safeStorage` is main-process-only). The key material is passed to PowerShell on stdin, never on a command line.

- **What DPAPI buys:** the raw key is no longer readable as a file. Other Windows users cannot decrypt it, and a `master.key` copied off the machine (a synced folder, a backup) is useless there.
- **What it does not buy:** DPAPI scopes to *your Windows user account*, not to InfinityKeys. **Malware running as you can still decrypt it.** Windows Hello protects app access, not the stored key. As on macOS, only the **vault passphrase** protects the key at rest from code that runs as you.
- **Migration:** a vault created before 0.3.13 holds a bare base64 key in `master.key`. The first time any process (app, CLI, MCP server) opens such a vault, the key is re-protected into the envelope. InfinityKeys writes and verifies the protected key in a temporary file, then atomically replaces the original. If staging, verification or replacement fails, the original file stays in place and the next open tries again.
- **Moving the vault:** a DPAPI-protected vault cannot be decrypted on another machine or Windows profile. To move keys, use an **encrypted export** (Settings → Export & Import) or a Recovery Backup — those are passphrase-based and portable.
- **If DPAPI is unavailable** (a broken PowerShell/.NET): InfinityKeys **refuses to store a vault key unprotected**. A passphrase-protected vault needs no DPAPI at all, so turning on the vault passphrase is always available, and disabling the passphrase is refused while DPAPI is down.

## Linux key file

`master.key` is a `0600` file. There is no OS key store in use yet; turning on the **vault passphrase** is the way to keep the stored blob from being usable on its own.

### Why the app-bound ACL isn't done yet

Restricting the item's ACL to the signed app (`-T`) would lock out the CLI and the MCP server, which read the vault directly. The complete fix is for the MCP server and CLI to ask the running app over a local socket, with the item bound to a Developer ID-signed app. That needs code signing and is on the backlog. Back up `vault.enc` (still encrypted) before any Keychain migration.

## Distribution

Builds are not code-signed yet: no Developer ID signature or notarization on macOS, no Authenticode signature on Windows. `asar` is off, so any local process can edit the app's JavaScript where it is installed. Auto-update is off by default and never runs on an unsigned build. Each release lists SHA-256 checksums; they show a download is intact, but they are not a substitute for a signature. Treat signing (macOS and Windows) as the gate for 1.0.

The release workflow builds and tests each platform with read-only access to the repository. A separate publish job, which runs no project code, is the only one that can write to the draft release. If you download a build, you may need `xattr -dr com.apple.quarantine /Applications/InfinityKeys.app` the first time.

## Out of scope (for now)

Code signing / notarization, Homebrew casks, multi-device sync, and treating other processes running as the same macOS user as hostile (that includes one profile's user against another's).
