<div align="center">

<img src="docs/assets/logo-3d.jpg" alt="InfinityKeys logo" width="72" />

# InfinityKeys for Omarchy

**Your AI API keys in one encrypted local vault, styled by your Omarchy theme.**

This is the `omarchy` branch: an Arch package and the Omarchy integration for [InfinityKeys](https://github.com/jacobcowanr/InfinityKeys). It is offered for Omarchy to include if its maintainers want it; Omarchy does not ship it today.

[![Arch package](https://github.com/jacobcowanr/InfinityKeys/actions/workflows/arch-package.yml/badge.svg?branch=omarchy)](https://github.com/jacobcowanr/InfinityKeys/actions/workflows/arch-package.yml?query=branch%3Aomarchy)
[![License](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)](LICENSE)

[Install](#install) · [What it adds on Omarchy](#what-it-adds-on-omarchy) · [Screenshots](#screenshots) · [Demo videos on YouTube](https://www.youtube.com/playlist?list=PLQVjPYkdO0DQ) · [Packaging notes](packaging/arch/README.md) · [Main README](https://github.com/jacobcowanr/InfinityKeys#readme)

</div>

---

<p align="center">
  <a href="https://github.com/jacobcowanr/InfinityKeys/raw/omarchy/docs/omarchy/infinitykeys-on-omarchy-real-vm.mp4"><img src="docs/omarchy/omarchy-real-theme-switch.png" alt="InfinityKeys running natively on Omarchy 4 (Tokyo Night and Catppuccin Latte) with real theme switching" width="100%" /></a>
</p>

<p align="center"><sub><b>Live demo on real Omarchy 4 (2:02, 1080p).</b> <a href="https://github.com/jacobcowanr/InfinityKeys/raw/omarchy/docs/omarchy/infinitykeys-on-omarchy-real-vm.mp4">Watch or download the MP4</a> (15.3 MB): native <code>pacman</code> install on Omarchy 4 (<code>aarch64</code>), live theme switching, and the keys working — Hermes Agent calls the gateway with one <code>ik-</code> key, falls over from a dead Groq key to a local Ollama model inside the same request, and manages keys through the 28-tool MCP server — plus the Hyprland <code>no_screen_share</code> blackout rule. Fake demo keys only.</sub></p>

<p align="center">
  <a href="https://github.com/jacobcowanr/InfinityKeys/raw/omarchy/docs/omarchy/infinitykeys-omarchy-concept.mp4"><img src="docs/omarchy/omarchy-themes.gif" alt="Switching Omarchy themes with omarchy-theme-set; the InfinityKeys window repaints in each new theme" width="100%" /></a>
</p>

<p align="center"><sub><b>Concept: how it would look shipped with Omarchy (0:56).</b> <a href="https://github.com/jacobcowanr/InfinityKeys/raw/omarchy/docs/omarchy/infinitykeys-omarchy-concept.mp4">Download the MP4</a> (7.3 MB): install with <code>omarchy-pkg-add</code>, seven theme switches, the gateway answering with one <code>ik-</code> key, and the screen-share rule. The desktop around the app is a mock-up, and the install scene shows the package as it would look in Omarchy's repository, which it is not in. The app windows are real captures made with Omarchy's own theme files and a fake demo vault.</sub></p>

<p align="center"><sub><b>Watch on YouTube:</b> all the InfinityKeys demo videos are in the <a href="https://www.youtube.com/playlist?list=PLQVjPYkdO0DQ">InfinityKeys playlist</a>.</sub></p>

## What it is

InfinityKeys keeps your AI provider API keys (OpenAI, Anthropic, Groq, OpenRouter and many more) in an encrypted local vault and checks that each one still works. Your agents get one local `ik-` key instead of your real ones: the built-in gateway sends each request to the first working key in your fallback chain, and moves to the next one inside the same request when a key is rate-limited, out of credits or revoked. Claude Code, Codex, OpenCode, Cursor and any OpenAI-compatible or Anthropic client can use it, and agents can manage keys through its MCP server.

Everything stays on your machine except the requests to the providers you chose. The full feature list, security model and CLI are in the [main README](https://github.com/jacobcowanr/InfinityKeys#readme) and [SECURITY.md](SECURITY.md).

## What it adds on Omarchy

Both features switch on only when Omarchy is found, and change nothing on other systems.

- **It follows your Omarchy theme.** InfinityKeys reads the active theme's `colors.toml` (Omarchy 4.x: `~/.local/state/omarchy/current/theme`, 3.x: `~/.config/omarchy/current/theme`) and repaints the moment you run `omarchy-theme-set`. A fresh install starts on the Omarchy theme; pick another theme in **Settings → Appearance** and your choice wins. All 24 themes Omarchy ships pass a WCAG AA text-contrast test ([`test/omarchy.test.js`](test/omarchy.test.js)).
- **Hide from screen sharing in one click.** **Settings → Appearance → Hide from screen sharing** adds Hyprland's `no_screen_share` rule for the InfinityKeys window, the same rule Omarchy uses for 1Password and Bitwarden. It writes two marked lines to `~/.config/hypr/hyprland.lua` (4.x) or `hyprland.conf` (3.x), touches nothing else, and you delete those lines to undo it.
- **A proper Arch package.** `pacman` installs it to `/opt/InfinityKeys` with a launcher entry, so the app launcher finds it and Hyprland window rules can match its window class, `infinitykeys`. The app never updates itself on Linux, so `pacman` stays in charge of updates.

## Install

On Omarchy or any Arch Linux (`x86_64` or `aarch64`):

```bash
git clone -b omarchy https://github.com/jacobcowanr/InfinityKeys.git
cd InfinityKeys/packaging/arch
makepkg -si
```

`makepkg` downloads the pinned source and Electron, builds the app, runs the test suite and hands the package to `pacman`. If Omarchy ever adds InfinityKeys to its repository, this becomes `omarchy-pkg-add infinitykeys`.

You get three commands:

| Command | What it does |
|---|---|
| `infinitykeys` | The desktop app (also in your launcher) |
| `infinitykeys-mcp` | The MCP server for agents, over stdio. Example: `claude mcp add infinitykeys -- infinitykeys-mcp` |
| `infinitykeys-cli` | The headless CLI: `gateway`, `check`, `health`, `usage`, `scan`, `reminders`, `monitor`, `mcp-config` |

Point an agent at the gateway with the universal key from the **Universal Key** page:

```bash
OPENAI_BASE_URL=http://127.0.0.1:8790/v1 OPENAI_API_KEY=<universal key>          # any /v1 client, model "auto"
ANTHROPIC_BASE_URL=http://127.0.0.1:8790/anthropic ANTHROPIC_AUTH_TOKEN=<universal key> claude
```

To remove it: `sudo pacman -Rns infinitykeys`. Your vault in `~/.infinitykeys` stays until you delete it.

## Screenshots

Captured with Omarchy's theme files and a fake demo vault; every key shown is fake or hidden.

<p align="center">
  <img src="docs/omarchy/omarchy-theme-grid.png" alt="The InfinityKeys vault in six Omarchy themes: Tokyo Night, Catppuccin Latte, Gruvbox, Rose Pine, Everforest and Nord" width="100%" />
</p>
<p align="center"><sub>The same vault in Tokyo Night, Catppuccin Latte, Gruvbox (top), Rose Pine, Everforest and Nord (bottom).</sub></p>

| | |
|---|---|
| <img src="docs/omarchy/vault.jpg" alt="Vault page in Gruvbox"><br>**Vault** (Gruvbox): key health at a glance, and which keys to swap | <img src="docs/omarchy/universal-key.jpg" alt="Universal Key page in Kanagawa"><br>**Universal Key** (Kanagawa): one `ik-` key, gateway URLs and the fallback chain |
| <img src="docs/omarchy/settings-screen-share.jpg" alt="Appearance settings in Tokyo Night with the Omarchy theme selected and the screen-share rule added"><br>**Settings → Appearance** (Tokyo Night): the Omarchy theme, and the screen-share rule just added | <img src="docs/omarchy/agent-monitor.jpg" alt="Agent Monitor page in Catppuccin Latte"><br>**Agent Monitor** (Catppuccin Latte): an agent of your choice reviews a secret-free snapshot of your keys |

## Tested

- **Real Omarchy 4 desktop (`aarch64`):** Tested end-to-end on Omarchy 4 in **Try Omarchy** — the `PKGBUILD` builds cleanly, tests pass, `pacman` installs the package, and InfinityKeys appears in the Omarchy launcher with its icon. Live theme switching (`omarchy-theme-set`), the `no_screen_share` blackout rule in screen recordings, the CLI, the MCP server (28 tools), and Hermes Agent failover through the local gateway (`ik-` key) all work.
- **CI (`x86_64`):** The [`arch-package`](.github/workflows/arch-package.yml) workflow runs on every packaging change in an `archlinux:latest` container. It checks `.SRCINFO`, lints with `namcap`, builds with `makepkg` and runs the tests, installs with `pacman -U`, checks every linked library, starts the app headless with the Catppuccin Latte theme and confirms it painted that theme, and confirms `infinitykeys-mcp` answers an MCP `initialize`.

Not yet tested in CI: `aarch64` container builds (GitHub Actions uses `archlinux:latest` on `x86_64`) and a bare-metal `x86_64` Omarchy desktop. Reports from Omarchy users are welcome in [Issues](https://github.com/jacobcowanr/InfinityKeys/issues).

## For Omarchy maintainers

[`packaging/arch/`](packaging/arch) holds the PKGBUILD, `.SRCINFO`, launcher entry and wrapper scripts. [Its README](packaging/arch/README.md) covers the installed layout, why Electron 45 is bundled rather than taken from Arch (Arch's newest is `electron44`), the `chrome-sandbox` handling, and how to update the package.

## License

Created by **[Jacob Cowan](https://github.com/jacobcowanr)**. [MIT License](LICENSE). Omarchy theme palettes in `test/fixtures/omarchy` come from [basecamp/omarchy](https://github.com/basecamp/omarchy) (MIT).
