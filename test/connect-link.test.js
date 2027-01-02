// The infinitykeys:// link. Any web page or program can open one, so only the exact shape counts, and all it carries is a request code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConnectLink, linkFromArgs, registersLinkItself } from '../src/main/connect-link.js';

const GOOD = 'infinitykeys://connect?request=0123456789';

test('only our exact link is accepted', () => {
  assert.equal(readConnectLink(GOOD, 'infinitykeys'), '0123456789');
  assert.equal(readConnectLink('infinitykeys-testing://connect?request=0123456789', 'infinitykeys-testing'), '0123456789');
  assert.equal(readConnectLink('INFINITYKEYS://connect/?request=0123456789', 'infinitykeys'), '0123456789', 'as systems may rewrite it');
  for (const bad of ['infinitykeys://connect', 'infinitykeys://connect?request=', 'infinitykeys://unlock?request=0123456789', 'https://connect?request=0123456789',
    'infinitykeys-testing://connect?request=0123456789', `${GOOD}&host=evil.example`, `${GOOD}&request=ABCDEFGHJK`, `${GOOD}#x`, `${GOOD}\n`, ` ${GOOD}`,
    'infinitykeys://user@connect?request=0123456789', 'infinitykeys://connect:80?request=0123456789', 'infinitykeys://connect/more?request=0123456789',
    'infinitykeys://connect?request=012345678', 'infinitykeys://connect?request=01234%35%36789', 'infinitykeys://connect?request=<img src=x>',
    'infinitykeys:connect?request=0123456789', 'infinitykeys://connect?request=' + 'A'.repeat(5000), '', null, undefined, 7, {}])
    assert.equal(readConnectLink(bad, 'infinitykeys'), null, String(bad).slice(0, 60));
});
test('on Windows and Linux the link is one of the arguments', () => {
  assert.equal(linkFromArgs(['C:\\InfinityKeys.exe', '--allow-file-access', GOOD], 'infinitykeys'), '0123456789');
  for (const none of [[], ['InfinityKeys.exe'], ['app', `--open=${GOOD}`], ['app', 'infinitykeys://unlock?request=0123456789'], undefined]) assert.equal(linkFromArgs(none, 'infinitykeys'), null);
});
test('the app registers the link itself only where the installer does not', () => {
  const at = (platform, packaged = true, windowsStore = false) => registersLinkItself({ platform, packaged, windowsStore });
  assert.deepEqual([at('win32'), at('linux'), at('darwin'), at('win32', true, true), at('win32', false), at('linux', false)], [true, true, false, false, false, false]);
});
