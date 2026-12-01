// Tests for the UI polish, accessibility, and renderer security hardening pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');

test('CSP restricts form-action and data-style filters unsafe CSS values', () => {
  assert.match(html, /form-action 'none'/);
  assert.match(js, /SAFE_STYLE_PROP\s*=/);
  assert.match(js, /!\/url\\s\*\\\(\|expression\\s\*\\\(/);
});

test('revealed secrets are cleared on render and destructive actions use confirmModal', () => {
  assert.match(js, /function clearRevealedSecrets\(\)/);
  assert.match(js, /function render\(\) \{\s*if \(!state\) return;\s*clearRevealedSecrets\(\);/);
  assert.match(js, /function confirmModal\(/);
  assert.match(js, /case 'ukRotate': if \(!await confirmModal\(/);
  assert.match(js, /case 'revokeMember': if \(!await confirmModal\(/);
  assert.match(js, /case 'revokeScoped': if \(!await confirmModal\(/);
});

test('vault stat tiles are clickable filter buttons with active styling', () => {
  assert.match(js, /<button type="button" class="card stat stat-filter stat-\$\{k\}/);
  assert.match(js, /data-vault-filter="/);
  assert.match(js, /aria-pressed="/);
  assert.match(css, /button\.stat-filter/);
  assert.match(css, /\.stat\.active-filter/);
});

test('pickModels focuses by keyId, palette supports arrow keys, and sidebar surfaces profile + palette', () => {
  assert.match(js, /document\.querySelector\(`\[data-model="\$\{CSS\.escape\(keyId\)\}"\]`\)/);
  assert.match(js, /e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/);
  assert.match(html, /id="navProfilePill"/);
  assert.match(html, /id="navPalBtn"/);
  assert.match(js, /pill\.textContent = state\.profile\.name/);
});
