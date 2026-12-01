#!/bin/bash
# Dev only: regenerate docs/screenshots/*.png from a throwaway demo vault with FAKE keys.
# Never touches ~/.infinitykeys: own data folder, file keystore, own Electron state, port 18791.
# Runs the app from source (the packaged app refuses debugger switches). Needs: npm install
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/node_modules/.bin/electron"
D="$(mktemp -d /tmp/ik-shots.XXXXXX)"
export INFINITYKEYS_HOME="$D/home" INFINITYKEYS_KEYSTORE=file INFINITYKEYS_DRY_OPEN=1 INFINITYKEYS_NO_STARTUP_CHECK=1 INFINITYKEYS_GATEWAY_PORT=18791
mkdir -p "$D/home"
node "$ROOT/scripts/seed-demo.js"
"$APP" "$ROOT" --user-data-dir="$D/ud" --remote-debugging-port=9335 >"$D/app.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -rf "$D"' EXIT
for i in $(seq 1 30); do curl -s -m1 http://localhost:9335/json >/dev/null 2>&1 && break; sleep 1; done
sleep 6   # let the key checks finish so statuses are filled in
node "$ROOT/scripts/make-screenshots.mjs" "$ROOT/docs/screenshots"
