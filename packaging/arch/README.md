# InfinityKeys for Arch Linux and Omarchy

Build InfinityKeys 0.3.10 for Arch Linux or Omarchy with the PKGBUILD below. This is a separate native branch with the clipboard-clearing fix, not the current desktop release. No native binary is published on GitHub Releases. It is written so a distribution such as Omarchy can build it into its own repository, or so it can go to the AUR. Whether Omarchy includes it is the Omarchy maintainers' decision.

InfinityKeys is a local, encrypted vault for AI provider API keys. It gives every agent one local `ik-` key, behind a gateway that tries the next working key when a provider fails, and it has an MCP server agents can call.

## Build and install

```bash
git init InfinityKeys-Omarchy
cd InfinityKeys-Omarchy
git fetch --depth=1 https://github.com/jacobcowanr/InfinityKeys.git ad256a5873004c0b44ef57d04fc4972ad97d08e1
git switch --detach FETCH_HEAD
cd packaging/arch
makepkg -si
```

`makepkg` runs `prepare`, `build`, `check` (the project's Node test suite, minus one repository-hygiene test that misfires under a build user) and `package`. Skip the tests with `makepkg -si --nocheck`.

## What gets installed

| Path | What it is |
|---|---|
| `/opt/InfinityKeys/` | The app: Electron plus the app sources, unpacked (no asar) |
| `/usr/bin/infinitykeys` | The desktop app |
| `/usr/bin/infinitykeys-mcp` | The MCP server (stdio), for agents |
| `/usr/bin/infinitykeys-cli` | The headless CLI: `gateway`, `check`, `health`, `usage`, `scan`, `reminders`, `monitor`, `mcp-config` |
| `/usr/share/applications/infinitykeys.desktop` | Launcher entry, `StartupWMClass=infinitykeys` |
| `/usr/share/icons/hicolor/1024x1024/apps/infinitykeys.png` | Icon |

The app id, the window class and the `.desktop` file are all `infinitykeys`, so a launcher, Hyprland window rules and a dock all match the running window to its entry.

Each user's data lives in `~/.infinitykeys`. On Linux the vault's data key is held in a key file with mode 0600; the user can wrap it in a passphrase.

## On Omarchy

The native build adds these features when Omarchy is detected:

- **Omarchy theme.** The app reads the active theme's `colors.toml` (Omarchy 4.x: `~/.local/state/omarchy/current/theme`, 3.x: `~/.config/omarchy/current/theme`) and repaints the moment the theme changes. A fresh install starts on it; a theme the user picks by hand wins. All 24 palettes Omarchy ships pass a WCAG AA text-contrast test (`test/omarchy.test.js`).
- **Hide from screen sharing.** One button in Settings adds Hyprland's `no_screen_share` rule for the app, the same rule Omarchy ships for 1Password and Bitwarden. It writes two marked lines to `~/.config/hypr/hyprland.lua` (4.x) or `hyprland.conf` (3.x) and edits nothing else.

## Packaging choices

- **Electron is bundled, not Arch's `electron`.** The app is built and tested against Electron 45, and Arch's newest is `electron44`. The Electron zip is a checksummed source (`_electron`), and `prepare()` stops if `package-lock.json` pins a different version. Bundling also keeps the Electron fuses the project sets (no `NODE_OPTIONS`, no `--inspect`).
- **The only network step is `npm ci` in `prepare()`,** with the versions in `package-lock.json`. `build()`, `check()` and `package()` run offline. Nothing is compiled: the one native Node module, `@napi-rs/canvas` (an optional dependency of `pdfjs-dist`), comes as a prebuilt binary for both x86_64 and aarch64.
- **No self-update.** The app updates itself only when it is a Developer ID-signed macOS build. On Linux it never downloads updates, so pacman stays in charge.
- **chrome-sandbox** is installed 0755. `infinitykeys.install` makes it setuid root only where unprivileged user namespaces are turned off; Arch's stock kernel has them on.
- **`options=(!strip !debug)`:** Electron ships stripped binaries already, and stripping them again can break them.

## Updating the package

1. Set `_commit` to the new commit (or switch the source to a release tag once one exists) and `pkgver` to the version in `package.json`.
2. If `package-lock.json` pins a new Electron, set `_electron` and take both zip checksums from Electron's `SHASUMS256.txt` for that release.
3. Run `updpkgsums`, then `makepkg --printsrcinfo > .SRCINFO`.
4. Run `namcap PKGBUILD` and `namcap infinitykeys-*.pkg.tar.zst`.

The source is GitHub's tarball of a fixed commit. If GitHub ever regenerates that tarball and the checksum stops matching, a release tag with an uploaded source archive is the fix.

## Previous Omarchy testing

- **Real Omarchy 4 (`aarch64`, with InfinityKeys 0.3.3):** Verified end-to-end on Omarchy 4 (`aarch64`, Try Omarchy VM) — `makepkg` builds and passes tests, `pacman` installs cleanly, the launcher entry and icon appear, live Omarchy theme sync and `no_screen_share` blackout work under Hyprland, both the CLI and `infinitykeys-mcp` (28 tools) work, and Hermes Agent runs through the local gateway with one `ik-` key, falling over from a dead key to a working one.
- **CI (`x86_64` and `aarch64`):** The workflow `.github/workflows/arch-package.yml` runs on every change here. In native Arch and official Omarchy builder containers it:
  - checks that `.SRCINFO` matches the PKGBUILD;
  - runs `namcap` on the PKGBUILD and the package, and `makepkg` with tests;
  - installs the package with `pacman -U` and checks every linked library with `ldd`;
  - starts the app headless with an Omarchy theme in place and confirms it painted that theme;
  - confirms `infinitykeys-mcp` answers an MCP `initialize`.

The ARM CI build runs natively on an ARM64 runner with the official Omarchy builder image. The CI checks are headless; the older real-VM result above is not a 0.3.10 test.

## License

MIT, see `LICENSE` in the repository root.
