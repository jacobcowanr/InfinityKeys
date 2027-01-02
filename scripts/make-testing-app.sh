#!/bin/bash
# Builds "/Applications/InfinityKeys (Testing).app" from the latest local build (npm run dist:local).
# Same app, fully separate data: own data folder, Keychain item, gateway port (18790) and Electron state,
# so it can run next to the main app and can never read or change the main vault.
# (CFBundleName must stay "InfinityKeys": Electron finds its helper apps by that name.)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/Backups/dist/mac-arm64/InfinityKeys.app"
DST="/Applications/InfinityKeys (Testing).app"
P="$DST/Contents/Info.plist"; PB=/usr/libexec/PlistBuddy
pkill -f "InfinityKeys \(Testing\).app/Contents/MacOS" 2>/dev/null || true; sleep 1
rm -rf "$DST"; ditto "$SRC" "$DST"
$PB -c "Set :CFBundleIdentifier com.infinitykeys.app.testing" "$P"
$PB -c "Set :CFBundleDisplayName 'InfinityKeys (Testing)'" "$P" 2>/dev/null || $PB -c "Add :CFBundleDisplayName string 'InfinityKeys (Testing)'" "$P"
# Its own link type, so a connection request for the installed app never opens this copy. (A build without links has none to change.)
$PB -c "Set :CFBundleURLTypes:0:CFBundleURLSchemes:0 infinitykeys-testing" "$P" 2>/dev/null || true
$PB -c "Add :LSEnvironment dict" "$P" 2>/dev/null || true   # Electron already ships one (MallocNanoZone); keep it
$PB -c "Add :LSEnvironment:INFINITYKEYS_HOME string $HOME/.infinitykeys-testing" \
    -c "Add :LSEnvironment:INFINITYKEYS_KEYSTORE string file" \
    -c "Add :LSEnvironment:INFINITYKEYS_KEYCHAIN_SERVICE string 'InfinityKeys Vault (Testing)'" \
    -c "Add :LSEnvironment:INFINITYKEYS_GATEWAY_PORT string 18790" \
    -c "Add :LSEnvironment:INFINITYKEYS_RELAY_HOST string mcp-test.infinitykeys.app" \
    -c "Add :LSEnvironment:INFINITYKEYS_LINK_SCHEME string infinitykeys-testing" \
    -c "Add :LSEnvironment:INFINITYKEYS_USER_DATA string '$HOME/Library/Application Support/InfinityKeys (Testing)'" "$P"
xattr -dr com.apple.quarantine "$DST"
echo "Built $DST"
