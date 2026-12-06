// Local configuration check only: no traffic, credentials, addresses, public tunnels, or settings writes.
import { detectInterfaces, isTailscaleIp } from './net.js';

export function inspectRemoteAccess(network = {}, interfaces = {}) {
  const live = new Set(detectInterfaces(interfaces).filter(i => i.kind !== 'loopback').map(i => i.address));
  const configured = [...new Set(Array.isArray(network?.hosts) ? network.hosts : [])];
  const tailscale = configured.filter(isTailscaleIp);
  const enabled = network?.enabled === true;
  const ready = tailscale.filter(x => live.has(x)).length;
  const summary = {
    mode: enabled ? 'network-opt-in' : 'loopback-only',
    configuredTailscale: tailscale.length,
    availableTailscale: ready,
    configuredNonTailscale: configured.length - tailscale.length,
    // Only local interface presence; this is not an exposure scan or proof of remote reachability.
    checksRemoteReachability: false
  };
  const next = !enabled ? 'The app is configured for local access only. Leave it off if no second device needs it.'
    : configured.length > tailscale.length ? 'Review the non-Tailscale binds. Prefer a private tailnet; do not expose the live gateway via a public tunnel.'
    : !ready ? 'No configured Tailscale address is present on this machine. Check the private tailnet before attempting remote access.'
    : 'A configured Tailscale address is present. Verify private tailnet access rules separately, using an expiring scoped key.';
  return { ...summary, next };
}
