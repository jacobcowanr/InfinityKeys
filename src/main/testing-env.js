// InfinityKeys (Testing).app self-configuration.
// The testing bundle is a full copy of the app with its own data home, file keystore, gateway port
// and Electron state, so it can run next to the real app and never touch the real vault or Keychain.
// Its launch env used to come from Info.plist LSEnvironment, but recent macOS ignores that on
// `open`/Finder launches — so the app detects its own (Testing) path and applies the defaults itself.
// MUST be imported before anything reads these env vars (paths.js reads them per call, but keep it
// first in the main process and the MCP server to be safe).
import os from 'node:os';
import path from 'node:path';

const TESTING_BUNDLE = /[\\/]InfinityKeys \(Testing\)\.app[\\/]/;

/**
 * Point a (Testing) bundle at its own data. These are always assigned, never merely defaulted: an inherited
 * INFINITYKEYS_* variable must not send the "isolated" copy to another vault, port or Keychain item.
 */
export function applyTestingEnv(env, execPath = '') {
  if (!TESTING_BUNDLE.test(execPath)) return false;
  env.INFINITYKEYS_HOME = path.join(os.homedir(), '.infinitykeys-testing');
  env.INFINITYKEYS_KEYSTORE = 'file';
  env.INFINITYKEYS_USER_DATA = path.join(os.homedir(), 'Library', 'Application Support', 'InfinityKeys (Testing)');
  env.INFINITYKEYS_KEYCHAIN_SERVICE = 'InfinityKeys Vault (Testing)';
  env.INFINITYKEYS_GATEWAY_PORT = '18790';
  env.INFINITYKEYS_RELAY_HOST = 'mcp-test.infinitykeys.app';
  env.INFINITYKEYS_LINK_SCHEME = 'infinitykeys-testing';
  return true;
}

/** True when this process runs from the (Testing) bundle. */
export const TESTING_BUILD = applyTestingEnv(process.env, process.execPath || '');
