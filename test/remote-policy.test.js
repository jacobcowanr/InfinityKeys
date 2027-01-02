// Which remote-connection actions need a fresh Touch ID or passcode check, and what works while locked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCKED_ALLOWED, securityLowering } from '../src/main/policy.js';

test('approving, turning on and answering while locked need a fresh check', () => {
  assert.ok(securityLowering('remote:approve', [{ requestId: 'x', access: 'view' }], {}));
  assert.ok(securityLowering('remote:set', [{ viewWhileLocked: true }], {}));
  assert.ok(securityLowering('remote:set', [{ on: true }], {}));
  assert.ok(securityLowering('remote:set', [{ on: false, viewWhileLocked: true }], {}), 'one safe change does not cover for the other');
});
test('closing the door never needs one', () => {
  for (const [channel, arg] of [['remote:set', { on: false }], ['remote:set', { viewWhileLocked: false }], ['remote:remove', 'c_x'], ['remote:removeAll'], ['remote:cancel'], ['remote:get'], ['remote:lookup', '01234-56789']])
    assert.equal(securityLowering(channel, [arg], {}), null, channel);
});
test('no remote channel works while locked', () => { for (const c of LOCKED_ALLOWED) assert.ok(!c.startsWith('remote:'), c); });
