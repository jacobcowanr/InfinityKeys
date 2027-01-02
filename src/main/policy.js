// Which IPC calls the renderer may make while InfinityKeys is locked, and which ones lower security
// (and so need a fresh Touch ID / app-passcode check even when "Ask for Touch ID" is off).
// Pure functions, no Electron imports, so they can be unit-tested.
import { guardrailsLoosened } from '../core/guardrails.js';

/** Accept privileged calls only from the current renderer's actual top-level frame and page. */
export function trustedDesktopSender(event, contents, url) {
  const frame = event.senderFrame;
  return !!contents && !!frame && event.sender === contents && frame === contents.mainFrame && frame.url === url;
}

/** The only calls allowed while locked. Everything else (every write, copy, reveal, export…) is refused. */
export const LOCKED_ALLOWED = new Set([
  'state:get', 'lock:state', 'lock:now', 'lock:unlock', 'auth:passcode',
  'vault:unlock', 'security:keyProtection',   // unseal a passphrase-wrapped profile
  'appearance:get', 'appearance:set', 'providers:list', 'open:external',
  'profiles:list', 'profiles:switch'   // switching opens the other profile locked
]);

const ACCESS_RANK = { off: 0, ask: 1, on: 2 };

/**
 * Returns a short reason ("turn Touch ID off", …) when this call would lower security, else null.
 * settings = the current vault settings.
 */
export function securityLowering(channel, args = [], settings = {}) {
  const a = args[0] && typeof args[0] === 'object' ? args[0] : {};
  const sec = settings.security || {};
  const net = settings.network || {};
  switch (channel) {
    case 'settings:update': {
      if (a.secretAccess !== undefined) {
        const cur = settings.secretAccess || (settings.allowAgentSecretRead === true ? 'on' : 'ask');
        if ((ACCESS_RANK[a.secretAccess] ?? 0) > (ACCESS_RANK[cur] ?? 1)) return 'give agents more access to raw secrets';
      }
      if (a.agentWriteAccess === 'on' && settings.agentWriteAccess !== 'on') return 'grant global broad write access (lets every agent change the vault without asking)';
      if (a.autoUpdate === true && settings.autoUpdate !== true) return 'turn on automatic app updates';
      if (a.providersFeedUrl !== undefined && a.providersFeedUrl !== (settings.providersFeedUrl || '')) return 'change the provider feed';
      return null;
    }
    case 'settings:upgrade': {
      if (a.touchId === false && sec.touchId) return 'turn Touch ID off';
      if (a.windowsHello === false && sec.windowsHello === true) return 'turn Windows Hello off';
      if (a.autoLockMin !== undefined) {
        const cur = Number(sec.autoLockMin) || 0; const next = Number(a.autoLockMin);
        if (!Number.isFinite(next) || (cur > 0 && (next === 0 || next > cur))) return 'relax auto-lock';
      }
      if (a.clipboardClearSec !== undefined) {
        const cur = Number(sec.clipboardClearSec ?? 30) || 0; const next = Number(a.clipboardClearSec);
        if (!Number.isFinite(next) || (cur > 0 && (next === 0 || next > cur))) return 'keep copied secrets on the clipboard longer';
      }
      if (a.clipboardWatch === true && !settings.clipboardWatch) return 'let InfinityKeys watch the clipboard';
      if (a.webhookUrl !== undefined && a.webhookUrl !== (settings.alerts?.webhookUrl || '')) return 'change the alert webhook';
      return null;
    }
    case 'network:set': {
      const hosts = Array.isArray(a.hosts) ? a.hosts : [];
      if (a.enabled && !net.enabled) return 'open the gateway to other devices';
      if (a.enabled && hosts.some(h => !(net.hosts || []).includes(h))) return 'listen on another network address';
      if (a.remoteUi && !net.remoteUi) return 'turn on the remote dashboard';
      return null;
    }
    case 'guardrails:set': {
      const loose = guardrailsLoosened(settings.guardrails, a);
      return loose.length ? `loosen the gateway guardrails (${loose.join(', ')})` : null;
    }
    case 'network:setPasscode': return net.uiPass?.hash ? 'change the remote passcode' : null;
    case 'security:setAppPasscode': return sec.appPass?.hash ? 'change the app passcode' : null;
    case 'security:clearAppPasscode': return 'remove the app passcode';
    case 'profiles:delete': return 'delete a profile';
    case 'data:removeAll': return 'remove ALL keys and credentials';
    case 'agentws:policy': {
      const cur = settings.agentWorkspace?.policy || {};
      if (['read', 'write'].some(k => a[k] === 'allow' && cur[k] !== 'allow')) return 'let the agent use project files without asking';
      return a.network === 'on' && cur.network !== 'on' ? 'let the agent\'s commands use the internet' : null;
    }
    case 'agentws:addHarness': return 'add another agent engine';
    case 'remote:approve': return 'connect an app to InfinityKeys';
    case 'remote:set': return a.on === true ? 'turn on remote connections' : a.viewWhileLocked === true ? 'answer remote connections while InfinityKeys is locked' : null;
    case 'scoped:create': return null;
    case 'writeGrants:create': return 'grant scoped expiring write access to an agent';
    default: return null;
  }
}

/** Error text the renderer recognises: it asks for the app passcode, sends it with auth:passcode, then retries. */
export const PASSCODE_REQUIRED = 'PASSCODE_REQUIRED';

/** Is a lock set up on this vault: an app passcode, Touch ID, or auto-lock? */
const lockConfigured = (sec = {}) => !!sec.appPass?.hash || !!sec.touchId || sec.windowsHello === true || Number(sec.autoLockMin) > 0;

/**
 * Should the app open locked? Otherwise quitting and reopening would walk straight past the lock.
 * Also with several profiles (the lock screen is the picker) and with a sealed (passphrase) vault.
 */
export const lockAtLaunch = ({ profiles = 1, sealed = false, security = {} } = {}) => profiles > 1 || sealed || lockConfigured(security);

/** Must a reveal or copy be confirmed (Touch ID or passcode)? An app passcode counts, with or without the Touch ID setting. */
export const revealNeedsAuth = (sec = {}) => !!sec.touchId || sec.windowsHello === true || !!sec.appPass?.hash;

/** Settings as the page may see them: no universal or network key, no passcode hashes, never the whole webhook URL. */
export function rendererSettings(s = {}) {
  const u = String(s.universalKey || '');
  // Older vaults can still contain these retired integration fields. Keep them outside the renderer.
  const { composioApiKey, composioSessionId, ...safeSettings } = s;
  let webhookHost = ''; try { webhookHost = s.alerts?.webhookUrl ? new URL(s.alerts.webhookUrl).host : ''; } catch {}
  return {
    ...safeSettings,
    universalKey: u ? `${u.slice(0, 7)}…${u.slice(-4)}` : '',
    network: { ...(s.network || {}), accessKey: s.network?.accessKey ? 'set' : '', uiPass: s.network?.uiPass?.hash ? 'set' : '' },
    security: { ...(s.security || {}), appPass: s.security?.appPass?.hash ? 'set' : '' },
    alerts: { ...(s.alerts || {}), webhookUrl: '', webhookHost }
  };
}

/** Everything the page gets while locked: enough to draw the lock screen and switch profile, nothing from the vault. */
export function lockedState({ unlockWith, version, update, platform, profile, profiles = [], gateway = {}, touchIdAvailable = false, windowsHelloIncluded = false, signedBuild = false, keyProtection = 'keychain' } = {}) {
  return {
    locked: true, unlockWith, version, update, platform, profile, profiles, touchIdAvailable, windowsHelloIncluded, signedBuild, keyProtection,
    keys: [], chain: [], chainPruned: 0, settings: null, health: null, checking: [],
    gateway: { running: !!gateway.running, port: gateway.port ?? null, error: null, stats: null },
    network: { enabled: false, bound: [] }
  };
}
