# Platforms and source builds

[← InfinityKeys](../README.md) · [All guides](index.md)

## Download

This README also describes development features on `main`. For what you can download today, see the published release notes.

Direct links below are for **InfinityKeys 3.13.3**. See the [latest release](https://github.com/jacobcowanr/InfinityKeys/releases/latest), [SHA-256 checksums](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/SHA256SUMS.txt) and [first-launch notes](https://infinitykeys.app/download).

| Platform | Downloads | Platform-specific features |
|---|---|---|
| **macOS** | **Apple Silicon:** [DMG](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys-3.13.3-arm64.dmg) · [ZIP](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys-3.13.3-arm64-mac.zip) | Touch ID when available, macOS Keychain, system-voice WAV, Apple Vision image text/labels and video-frame text, and offline English transcription with a separately installed Whisper model |
| **Windows** | **x64:** [Microsoft Store](https://apps.microsoft.com/detail/9N3FQNF6026R)<br>**x64 + Arm64:** [Setup EXE](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys.Setup.3.13.3.exe)<br>**Portable:** [x64 ZIP](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys-3.13.3-win.zip) · [Arm64 ZIP](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys-3.13.3-arm64-win.zip) | Windows Hello on Windows 11 for unlock and sensitive approvals; gateway stays active when the window closes to the tray; manual update check; system-voice WAV |
| **Linux** | **x64:** [AppImage](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys-3.13.3.AppImage) · [DEB](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/infinitykeys_3.13.3_amd64.deb)<br>**Arm64:** [AppImage](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/InfinityKeys-3.13.3-arm64.AppImage) · [DEB](https://github.com/jacobcowanr/InfinityKeys/releases/download/v3.13.3/infinitykeys_3.13.3_arm64.deb) | App-passcode lock; the Mac-specific media tools and system-voice speech are not available |
| **Arch Linux / Omarchy** | [Build from source](https://github.com/jacobcowanr/InfinityKeys/tree/omarchy-0.3.9/packaging/arch) · No published binary | Omarchy theme following and an optional Hyprland screen-sharing rule |

> [!NOTE]
> The standalone installers from GitHub are not publisher-signed. Download only from the official [release](https://github.com/jacobcowanr/InfinityKeys/releases/latest), verify the checksum, and follow the platform instructions. Windows can check for updates, but unsigned releases do not install automatically.

[See what’s new in the published release](https://infinitykeys.app/whats-new).

## Run from source

To reproduce a published release rather than build the default branch, check out its tag. The example below builds v3.13.3. The release source requires Node.js 24 or newer.

```bash
git clone https://github.com/jacobcowanr/InfinityKeys.git
cd InfinityKeys
git checkout v3.13.3
npm ci
npm start
```

- **Tests:** `npm test` (uses fake keys, a temp home directory, and the file keystore—never touches your live vault).
- **Package locally:** `npm run dist` on macOS, `npm run dist:win` on Windows, or `npm run dist:linux` on Linux (outputs to `dist/`). Follow the [platform notes](https://infinitykeys.app/download) for first launch.
- **Testing side-by-side:** `scripts/make-testing-app.sh` builds an isolated `"InfinityKeys (Testing)"` copy using `INFINITYKEYS_HOME`, `INFINITYKEYS_KEYCHAIN_SERVICE`, `INFINITYKEYS_GATEWAY_PORT`, and `INFINITYKEYS_USER_DATA`.
