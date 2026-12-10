# Publishing InfinityKeys to the Microsoft Store

Status: packaging is wired up. The submission itself is manual (your Partner
Center account) — nothing here publishes automatically.

## How it works

- The Store package is an **AppX** (`.appx`), built by electron-builder.
  AppX is the format the pinned `electron-builder` 26.x supports; the newer
  MSIX target is still beta in the unreleased electron-builder 27, so we use
  AppX for now and can migrate to `.msixupload` later.
- The Store **re-signs** the package during submission. No code-signing
  certificate is used for the Store build. (A certificate only matters for
  direct sideloading outside the Store.)
- AppX packaging must run on **Windows**. On a Mac, `npm run dist:store` will
  not work. Use a Windows machine or the GitHub Actions `store` job.
- Store builds do **not** use `electron-updater` or check GitHub; the Store handles updates
  (`updateSource` in `src/main/update-check.js`, from Electron's `process.windowsStore`).
  The NSIS/zip builds from `npm run dist:win` keep self-managed updates.

## One-time setup (your account)

1. Create a Microsoft developer/Partner Center account at
   https://storedeveloper.microsoft.com/ (Individual account). Registration
   is currently **free** — Microsoft waived the old $19 individual fee in
   the new onboarding flow — but you must complete identity verification
   (government ID + selfie) in that flow.
2. In Partner Center, create a Windows app and **reserve the name**
   "InfinityKeys".
3. Open the app's **Product identity** page and copy these exact values:

   - Package/Identity Name
   - Publisher (the `CN=...` value)
   - Publisher Display Name
   - Application Id (usually just the app name, e.g. `InfinityKeys`)

4. Put those exact values in `package.json` under `build.appx`
   (`identityName`, `publisher`, `publisherDisplayName`,
   `applicationId`). Done for the reserved InfinityKeys app — the values
   currently in the repo are the real Partner Center values (from the
   Product identity page, 2026-12-06; Partner Center does not assign a
   separate Application Id for MSIX/PWA products, so `InfinityKeys` is
   kept in the manifest):

   ```json
   "appx": {
     "identityName": "JacobCowan.InfinityKeys",
     "applicationId": "InfinityKeys",
     "publisher": "CN=000B55E8-3E67-4E00-A26B-05D63CCBFE12",
     "publisherDisplayName": "Jacob Cowan"
   }
   ```

   Store ID: `9N3FQNF6026R`
   (https://apps.microsoft.com/detail/9N3FQNF6026R)

   Partner Center rejects the upload if the package identity/publisher do
   not match the reserved app exactly.
5. Review `PRIVACY.md` and publish it at a public URL (for example the
   GitHub file URL). Partner Center requires a privacy policy URL because
   the app transmits API keys to the providers you configure.

## Building the package

On Windows:

```powershell
npm ci
npm run dist:store
```

This builds the x64 AppX package into `dist/`
(`InfinityKeys-<version>.appx`). The Store submission is x64-only for now:
electron-builder 26 cannot cross-build an ARM64 AppX from an x64 Windows
host (its ARM64 `makeappx` fails to spawn), verified in CI 2026-12-06. Add
ARM64 later from an ARM64 runner or after the builder/MSIX upgrade.

Or in GitHub Actions: run the **release** workflow manually
(`workflow_dispatch`) or push a `v*` tag. The `store` job builds the x64
package on `windows-latest` and keeps it as the
`InfinityKeys-MicrosoftStore` workflow artifact. Download the `.appx`
file from that artifact.

Tile/logo assets live in `build/appx/` (generated from `build/icon.png`).
electron-builder substitutes sample assets if a file is missing — the
files in that folder are the real InfinityKeys tiles, keep them.

## Submission checklist

1. Upload the x64 `.appx` package to the submission.
2. Store listing:
   - Description: start from the `description` in `package.json` and the
     README. Keep it factual — local encrypted vault, health checks,
     universal key with failover, MCP server.
   - Screenshots: current captures are in `docs/screenshots/`. Regenerate
     them from the fake demo vault first — older captures may show real
     key names (see the demo-vault note in the README/skill).
   - Category: Developer Tools.
   - Age rating: complete the questionnaire honestly (the app handles
     secrets; no user-generated content sharing).
   - Privacy policy URL: the published `PRIVACY.md`.
   - Support contact: your public contact email/URL.
3. Capabilities declared in the package (already set in `package.json`):
   - `runFullTrust` — required for Electron, added automatically.
   - `internetClient` — health checks and provider requests you trigger.
   - `privateNetworkClientServer` — the local gateway / LAN remote UI.
4. Pricing: choose Free (or set a price if that changes later).
5. Submit for certification and fix anything it reports. First
   certification commonly takes a few business days.

## Local testing note

An unsigned Store `.appx` will not sideload-install as-is; the Store signs
it at submission. For local install tests you need a self-signed
certificate whose Subject matches `appx.publisher` (electron-builder has
`create-self-signed-cert`), or simply trust the certification pass. The
NSIS build remains the easy local test path.

## Known considerations

- electron-builder's MSIX target is beta/unreleased (v27). Migrate from
  AppX to MSIX once that ships stable and the pinned builder is bumped.
- The in-app updater (`electron-updater`) applies to NSIS builds only.
  In the Store build, updates arrive through the Store. Watch for any
  updater errors during certification.
