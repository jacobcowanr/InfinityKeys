# Contributing to InfinityKeys

Thanks for wanting to help. InfinityKeys is a local key vault — please treat the repo, tests and issue tracker as if a leaked secret would be a real incident.

## Ground rules

- **Never commit, paste, or file a real API key, vault file, backup, or Keychain dump.** Tests and examples use obvious fakes only (`ik-xxxxxxxx`, `sk-proj-fakefakefake0000000000`, `sk-or-v1-fakefake…`).
- **Never read or print keys from a developer's machine** (`~/.infinitykeys/`, `~/Library/Application Support/InfinityKeys` if present, Desktop secret files, or a live Keychain item) in order to write a test or a doc.
- Do not include real LAN or Tailscale addresses in logs, screenshots, or fixtures. Use `127.0.0.1`, `192.168.1.20`, or `100.101.102.103` as in the existing tests.
- Do not add analytics, crash reporters, or network calls that can carry secrets off the machine without a clear, documented opt-in.

## Development setup

```bash
# Clone this repository first, then:
cd InfinityKeys
npm install
npm test
npm start
```

Point isolated tests at a temporary home so you never touch a real vault:

```bash
export INFINITYKEYS_HOME=/tmp/infinitykeys-dev
export INFINITYKEYS_KEYSTORE=file
```

`npm test` runs `node --test test/*.test.js`. Tests must mock `fetch` and, where they spawn tools, must not talk to live provider APIs.

## Project layout

- `src/main/` — Electron main process and preload
- `src/renderer/` — desktop UI, themes
- `src/core/` — vault, crypto, gateway, import, health, usage
- `src/mcp/` — stdio MCP server
- `src/agent/` — monitor agent
- `src/remote/` — phone dashboard
- `src/cli/` — `infinitykeys` CLI
- `test/` — unit tests with fixtures
- `data/` — bundled provider and pricing data

## Pull requests

- Add or update tests for the behaviour you change.
- Keep the renderer free of raw secrets (masked values in the UI, copy/reveal only through main-process IPC).
- If you touch failover, parking, or health states, extend the mocked gateway tests (`test/fallback.test.js`, `test/credits.test.js`, and friends).
- If you touch themes, keep contrast test coverage and the phone dashboard in sync.
- Do not commit `node_modules/`, `dist/`, `Backups/`, `~/.infinitykeys/`, `.env`, `*.enc`, or `*.ikbackup`.
- Do not add a git remote hook or a screenshot that shows a live key.

## Docs

User-facing docs live in `README.md`, `SECURITY.md`, and `docs/`. If you change a route, a setting, or a trust boundary, update those files in the same PR. Screenshots are regenerated with `scripts/make-screenshots.sh` (demo vault, fake keys only) and the 3D diagrams with `node scripts/make-diagrams.mjs`.

## License

Contributions are accepted under the project's [MIT License](LICENSE). See the license section of the README.
