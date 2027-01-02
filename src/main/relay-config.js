// Which relay this app talks to, and which links open it. Both are fixed: nothing the relay or a link says can change them.
import { userDataOverride } from './user-data.js';

const LIVE = Object.freeze({ host: 'mcp.infinitykeys.app', scheme: 'infinitykeys' });

/** Only a copy that keeps its own data (the Testing app, a test) may point somewhere else. */
export function relayConfig(env = process.env) {
  if (!userDataOverride(env)) return { ...LIVE };
  const { INFINITYKEYS_RELAY_HOST: host = '', INFINITYKEYS_LINK_SCHEME: scheme = '' } = env;
  return {
    host: /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(host) ? host : LIVE.host,
    scheme: /^infinitykeys-[a-z]+$/.test(scheme) ? scheme : LIVE.scheme
  };
}

/** Always encrypted, except a relay on this same computer. */
export const relayOrigin = (host) => `${/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) ? 'http' : 'https'}://${host}`;
