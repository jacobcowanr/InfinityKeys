// Remote connections for whichever profile is open: its connector, the request waiting for a decision, and the approval window.
import { publicRemote } from '../core/remote-connections.js';
import { createRemoteTools } from '../core/remote-tools.js';
import { createRelayConnector } from './relay-connector.js';

const REQUEST_MS = 10 * 60_000;          // as long as the relay keeps a request
const LOCKED = 'InfinityKeys is locked. Unlock it first.';

export function createRemoteAccess({ host, appVersion, getVault, isLocked, isSealed, lockRevision, profileName, askPerson, limiter, audit, openExternal, changed, keysChanged, showWindow, now = Date.now, connector = createRelayConnector }) {
  let current = null;
  let held = null;                       // { id, until }: a link nobody has looked at yet
  let onScreen = null;                   // { id, until }: the request being decided. The time limit covers a page that went away

  const fresh = (x) => (x && now() < x.until ? x : null);
  const running = () => { if (!current) throw new Error(LOCKED); return current; };

  /** A yes counts only if the app stayed unlocked, in the same profile, from the question to the answer. */
  async function approver(info) {
    const revision = lockRevision(), answer = await askPerson(info);
    return isLocked() || revision !== lockRevision() ? { approved: false, reason: 'InfinityKeys was locked.' } : answer;
  }

  function stop(reason) { current?.stop(reason); current = null; onScreen = null; }

  return {
    /** The open profile's vault, read fresh on each use (a Vault object follows the active profile).
     *  Starting again stops the old connector, and its `stopped` checks keep late work from reaching the next profile's vault. */
    start() {
      stop('profile');
      if (isSealed()) return;
      const vault = getVault();
      current = connector({ getVault: () => vault, isLocked, tools: createRemoteTools({ vault, approver, limiter, audit, onChange: keysChanged }), host, appVersion, openExternal, audit, onChange: changed });
      current.start();
    },
    stop,
    wake() { current?.wake(); },
    sync() { current?.sync(); },
    lockChanged() { if (isLocked()) onScreen = null; current?.lockChanged(); },

    /** A link was opened. It waits for the app to be started and unlocked, but never touches a request on screen.
     *  While one is already waiting, a second link is ignored: a page or program cannot swap out the request the person will see. */
    openLink(id) {
      if (!id || fresh(onScreen) || fresh(held)) return;
      held = { id, until: now() + REQUEST_MS };
      showWindow(); changed();
    },
    get: () => ({ ...publicRemote(getVault()), profile: profileName(), status: current?.status() ?? 'off', lost: current?.lost() ?? [], pending: fresh(held)?.id ?? null }),
    /** typed: a code someone typed, or the held link's. */
    async lookup(typed) {
      const c = running(), mine = onScreen = { id: null, until: now() + REQUEST_MS };
      held = null;
      try {
        const request = await c.readRequest(typed);
        mine.id = request.requestId;
        return request;
      } catch (e) { if (onScreen === mine) onScreen = null; throw e; }
    },
    async approve({ requestId, access } = {}) {
      const mine = fresh(onScreen), r = await running().approve(mine && mine.id === requestId ? requestId : '', access);
      if (onScreen === mine) onScreen = null;
      return r;
    },
    cancel() { onScreen = null; current?.cancel(); },
    remove(id) { running().remove(id); },
    removeAll() { running().removeAll(); },
    set({ on, viewWhileLocked } = {}) {
      if (typeof on === 'boolean') running().setOn(on);
      if (typeof viewWhileLocked === 'boolean') running().setViewWhileLocked(viewWhileLocked);
    }
  };
}
