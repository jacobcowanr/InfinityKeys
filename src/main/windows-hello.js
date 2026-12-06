// Main-process only. Load a fixed packaged binary, never one named by a
// setting, renderer call, working directory, or environment variable.
import { createRequire } from 'node:module';
import path from 'node:path';

export function packagedWindowsHello({ platform, packaged, resources }) {
  if (platform !== 'win32' || !packaged || !resources) return null;
  try {
    const mod = createRequire(import.meta.url)(path.join(resources, 'infinitykeys-hello.node'));
    return typeof mod.verify === 'function' ? mod : null;
  } catch { return null; }
}

export function windowsUnlockMethod({ enabled, profiles, platform }) {
  if (platform !== 'win32' || enabled !== true) return null;
  // Hello authenticates the Windows account, not an InfinityKeys profile in a
  // shared account. In that case only each profile's own passcode is accepted.
  if (profiles > 1) return 'passcode';
  return 'windows-hello';
}

export async function verifyWindowsHello({ addon, window, snapshot, reason, stillCurrent }) {
  if (!addon || !window || window.isDestroyed()) return false;
  try {
    const hwnd = window.getNativeWindowHandle();
    if (hwnd.length !== 8 && hwnd.length !== 4) return false;
    const id = hwnd.length === 8 ? hwnd.readBigUInt64LE(0) : BigInt(hwnd.readUInt32LE(0));
    return !!id && await addon.verify(id, reason ? `Confirm to ${String(reason).slice(0, 140)}` : 'Unlock InfinityKeys') === true && !window.isDestroyed() && stillCurrent(snapshot);
  } catch { return false; }
}
