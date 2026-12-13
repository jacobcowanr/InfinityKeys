// A Microsoft Store install is updated by the Store: it never reads GitHub releases and never sends anyone to another installer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadsPage, installerName, storeUpdatesPage, updatePage, updateSource } from '../src/main/update-check.js';
import { updateControls } from '../src/renderer/update-row.js';
import { translate } from '../src/renderer/i18n.js';
import pkg from '../package.json' with { type: 'json' };

const source = (over) => updateSource({ packaged: true, platform: 'win32', windowsStore: false, signed: () => false, ...over });
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const controls = (updateFrom, update = { status: 'idle', message: '' }, over = {}) =>
  updateControls({ updateFrom, update, platform: 'win32', signedBuild: false, settings: {}, ...over }, esc, s => s);
const acts = (html) => [...html.matchAll(/data-act="(\w+)"/g)].map(m => m[1]);

test('a Store install gets its updates from the Store', () => {
  assert.equal(source({ windowsStore: true }), 'store');
});

test('every other build keeps the update source it had', () => {
  assert.equal(source({ packaged: false }), 'dev');
  assert.equal(source({}), 'notice');
  assert.equal(source({ platform: 'linux' }), 'notice');
  assert.equal(source({ platform: 'darwin' }), 'notice');
  assert.equal(source({ platform: 'darwin', signed: () => true }), 'auto');
});

test('a Store install opens the Store and never GitHub, whatever the update status says', () => {
  for (const status of ['idle', 'available', 'ready', 'error']) assert.equal(updatePage('store', status), storeUpdatesPage, status);
  assert.match(storeUpdatesPage, /^ms-windows-store:\/\//);
});

test('other installs open the download page only when a newer version is out', () => {
  assert.equal(updatePage('notice', 'available'), downloadsPage);
  assert.equal(updatePage('notice', 'current'), null);
  assert.equal(updatePage('dev', 'idle'), null);
});

test('Settings in a Store install offers only the Microsoft Store', () => {
  // Even a leftover "available" status must not bring back the GitHub download.
  const { row, buttons } = controls('store', { status: 'available', version: '9.9.9', message: 'Version 9.9.9 is available.' });
  assert.deepEqual(acts(buttons), ['updDownloads']);
  assert.match(buttons, /Open Microsoft Store/);
  assert.match(row, /The Microsoft Store keeps InfinityKeys up to date\./);
  assert.doesNotMatch(row + buttons, /GitHub|setNotices|setAuto|9\.9\.9|Open downloads/);
});

test('Settings elsewhere keeps the check button, the daily-notice box and the download button', () => {
  const win = controls('notice', { status: 'available', version: '9.9.9', message: 'Version 9.9.9 is available.' });
  assert.deepEqual(acts(win.buttons), ['updCheck', 'updDownloads']);
  assert.match(win.buttons, /class="btn upd-glow"/, 'the download button glows blue while a release waits');
  assert.doesNotMatch(controls('notice').buttons, /upd-glow/);
  assert.match(win.row, /id="setNotices"/);
  assert.match(win.row, /Version 9\.9\.9 is available\./);
  assert.doesNotMatch(win.row, /id="setAuto"/);
  assert.match(controls('notice').buttons, /id="updDownloads" hidden/);
  assert.match(controls('notice', undefined, { platform: 'darwin' }).row, /id="setAuto"/);
  assert.deepEqual(acts(controls('auto', { status: 'ready', message: '' }, { platform: 'darwin' }).buttons), ['updCheck', 'updDownloads', 'updInstall']);
});

test('the Store wording is translated', () => {
  for (const s of ['App updates', 'Open Microsoft Store', 'The Microsoft Store keeps InfinityKeys up to date.']) assert.notEqual(translate('es', s), s, s);
});


test('Windows NSIS release asset names stay compatible with the update checker', () => {
  const values = { productName: pkg.build.productName, version: '9.8.7', ext: 'exe' };
  const artifact = pkg.build.nsis.artifactName.replace(/\$\{(\w+)\}/g, (_, id) => values[id] ?? id);
  assert.equal(artifact, installerName(values.version, { platform: 'win32', arch: 'x64' }));
  assert.equal(artifact, installerName(values.version, { platform: 'win32', arch: 'arm64' }));
});
