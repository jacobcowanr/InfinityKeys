// Windows gets the Mac's look: no separate title bar or menu bar, the sidebar runs to the top, and the controls sit on the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleBarOverlay, translucency, windowChrome } from '../src/main/window-chrome.js';

test('Windows hides its title bar and keeps minimize, maximize and close', () => {
  const chrome = windowChrome('win32', 'dark');
  assert.equal(chrome.titleBarStyle, 'hidden');
  assert.ok(chrome.titleBarOverlay.height >= 30);
});

test('Mac and Linux windows stay as they were', () => {
  assert.deepEqual(windowChrome('darwin', 'dark'), { titleBarStyle: 'hiddenInset' });
  assert.deepEqual(windowChrome('linux', 'dark'), { titleBarStyle: 'default' });
});

test('the window buttons are dark on light themes and light on dark ones', () => {
  assert.equal(titleBarOverlay('light').symbolColor, '#1b1b1f');
  assert.equal(titleBarOverlay('daybreak').symbolColor, '#1b1b1f');
  assert.equal(titleBarOverlay('steel').symbolColor, '#ffffff');
  assert.equal(titleBarOverlay('dark').symbolColor, '#ffffff');
  assert.equal(titleBarOverlay('pro-terminal').symbolColor, '#ffffff');
});

test('Pro Terminal is see-through on Mac and Windows 11 22H2 or newer, solid everywhere else', () => {
  const t = (over) => translucency({ platform: 'win32', release: '10.0.22621', theme: 'pro-terminal', effects: true, ...over });
  assert.equal(t({ platform: 'darwin', release: '27.2.0' }), 'vibrancy');
  assert.equal(t({}), 'acrylic');
  assert.equal(t({ release: '10.0.22000' }), null);
  assert.equal(t({ release: '10.0.19045' }), null);
  assert.equal(t({ platform: 'linux' }), null);
  assert.equal(t({ theme: 'dark' }), null);
  assert.equal(t({ effects: false }), null);
});
