// The sidebar Settings gear sits outside <nav id="nav">, so the nav click handler and the active-state loop must cover it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sidebarUpdateMode } from '../src/renderer/update-row.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');

test('the Settings gear is outside #nav but still navigates and highlights', () => {
  const nav = html.slice(html.indexOf('<nav id="nav"'), html.indexOf('</nav>'));
  assert.ok(!nav.includes('data-view="settings"'), 'gear is in .nav-bottom, not <nav>');
  assert.match(html, /<button data-view="settings" class="nav-icon-btn"/);
  assert.match(js, /closest\('#nav button, \.nav-bottom button\[data-view\]'\)/, 'click handler covers the gear');
  assert.match(js, /querySelectorAll\('#nav button, \.nav-bottom button\[data-view\]'\)/, 'active state covers the gear');
});

test('every data-view button in the sidebar maps to a real view', () => {
  const views = [...html.matchAll(/data-view="([a-z]+)"/g)].map(m => m[1]);
  for (const v of views) if (v !== 'activity') assert.match(js, new RegExp(`\\n  ${v}\\([^\\n)]*\\) \\{`), `views.${v} exists`);
  assert.match(js, /lastActivity/, 'the Activity nav item opens the remembered subtab');
});

test('sidebar update button starts neutral, next to Settings', () => {
  assert.match(html, /data-view="settings"[\s\S]*?<button[^>]*id="navUpdateBtn"[^>]*class="nav-upd-btn"[^>]*data-act="updAction"/);
  assert.match(js, /classList\.toggle\('upd-avail', mode === 'download' \|\| mode === 'install'\)/);
  assert.match(js, /case 'updAction':/);
});

const updateMode = (status, latest, overrides = {}, dismissedVersion) =>
  sidebarUpdateMode({ version: '0.3.13', updateFrom: 'notice', update: { status, version: latest }, ...overrides }, dismissedVersion);

test('only confirmed newer downloads or installs get the update indicator', () => {
  for (const status of ['idle', 'checking', 'downloading', 'current', 'error', 'dev'])
    assert.equal(updateMode(status, '0.3.14'), 'check', status);
  for (const latest of ['0.3.12', '0.3.13', undefined, 'unknown', '0.3.14-alpha.1'])
    for (const status of ['available', 'ready']) assert.equal(updateMode(status, latest), 'check');
  assert.equal(updateMode('available', '0.3.14'), 'download');
  assert.equal(updateMode('ready', '0.3.14'), 'install');
  assert.equal(updateMode('available', '0.3.9'), 'check', 'compare version parts numerically');
});

test('dismissed, locked and Store states cannot leave a stale blue indicator', () => {
  assert.equal(updateMode('available', '0.3.14', {}, '0.3.14'), 'check');
  assert.equal(updateMode('available', '0.3.15', {}, '0.3.14'), 'download');
  assert.equal(updateMode('ready', '0.3.14', { locked: true }), 'locked');
  assert.equal(updateMode('ready', '0.3.14', { sealed: true }), 'locked');
  assert.equal(updateMode('available', '0.3.14', { updateFrom: 'store' }), 'store');
});

test('the sidebar presents the requested order and Local Models has a Settings entry', () => {
  const nav = html.slice(html.indexOf('<nav id="nav"'), html.indexOf('</nav>'));
  assert.deepEqual([...nav.matchAll(/data-view="([a-z]+)"/g)].map(m => m[1]),
    ['home', 'vault', 'providers', 'universal', 'agentkeys', 'agents', 'leaks', 'activity', 'team']);
  const settings = js.slice(js.indexOf('  settings() {'), js.indexOf('// Keys the vault holds'));
  assert.ok(settings.includes('data-goto="localmodels"'));
});

test('Universal Key contains the local Ollama inventory; Settings opens that same panel', () => {
  const universal = js.slice(js.indexOf('  universal() {'), js.indexOf('  providers() {'));
  assert.ok(universal.includes('id="localModelsPanel"'), 'inventory is on Universal Key');
  assert.ok(universal.includes('id="localModelsResults"'));
  assert.doesNotMatch(js, /^  localmodels\(\) \{/m, 'there is no separate Local Models page');
});
