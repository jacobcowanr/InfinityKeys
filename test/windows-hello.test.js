import test from 'node:test';
import assert from 'node:assert/strict';
import { packagedWindowsHello, verifyWindowsHello, windowsUnlockMethod } from '../src/main/windows-hello.js';
import { lockAtLaunch, revealNeedsAuth, securityLowering, lockedState } from '../src/main/policy.js';

test('Windows Hello is never inferred from OS alone, and enrollment keeps the lock on', () => {
  const one = { platform: 'win32', profiles: 1 };
  assert.equal(windowsUnlockMethod(one), null);
  assert.equal(windowsUnlockMethod({ ...one, enabled: true }), 'windows-hello');
  assert.equal(windowsUnlockMethod({ ...one, enabled: true, profiles: 2 }), 'passcode');
  assert.equal(windowsUnlockMethod({ ...one, enabled: true, platform: 'darwin' }), null);
  assert.equal(lockAtLaunch({ security: { windowsHello: true } }), true);
  assert.equal(revealNeedsAuth({ windowsHello: true }), true);
  assert.equal(securityLowering('settings:upgrade', [{ windowsHello: false }], { security: { windowsHello: true } }), 'turn Windows Hello off');
  assert.equal(lockedState({ windowsHelloIncluded: true }).windowsHelloIncluded, true);
  assert.equal(packagedWindowsHello({ platform: 'win32', packaged: false, resources: 'fake' }), null);
});

test('only verified Hello on the same live window, lock, and profile is accepted', async () => {
  const hwnd = Buffer.alloc(8);
  hwnd.writeBigUInt64LE(123n);
  let destroyed = false;
  let authStamp = 1;
  const snapshot = authStamp;
  const opts = {
    window: { getNativeWindowHandle: () => hwnd, isDestroyed: () => destroyed },
    snapshot, stillCurrent: stamp => stamp === authStamp,
  };
  const check = addon => verifyWindowsHello({ ...opts, addon });
  assert.equal(await check(null), false);
  assert.equal(await check({ verify: async () => false }), false);
  assert.equal(await check({ verify: async () => 'true' }), false);
  assert.equal(await check({ verify: async () => { throw Error('cancelled'); } }), false);
  assert.equal(await check({ verify: async (id, prompt) => id === 123n && prompt === 'Unlock InfinityKeys' }), true);
  assert.equal(await verifyWindowsHello({ ...opts, reason: 'change the app passcode',
    addon: { verify: async (id, prompt) => id === 123n && prompt === 'Confirm to change the app passcode' } }), true);
  assert.equal(await check({ verify: async () => { authStamp++; return true; } }), false);
  authStamp = snapshot;
  assert.equal(await check({ verify: async () => { destroyed = true; return true; } }), false);
});
