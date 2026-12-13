// The sidebar Settings gear sits outside <nav id="nav">, so the nav click handler and the active-state loop must cover it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('the glowing blue update button sits next to Settings in .nav-bottom', () => {
  assert.match(html, /data-view="settings"[\s\S]*?<button[^>]*id="navUpdateBtn"[^>]*class="[^"]*upd-glow[^"]*"[^>]*data-act="updAction"/);
  assert.match(js, /case 'updAction':/);
});
