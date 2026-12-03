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
  // The palette hint follows the platform: ⌘K on macOS, Ctrl K on Windows and Linux.
  assert.match(js, /const paletteKey = \(\) => \(onMac\(\) \? '⌘K' : 'Ctrl K'\)/);
  assert.match(js, /renderProfileSwitch\(\);\s*renderPaletteHint\(\);/);
  assert.match(js, /\(e\.metaKey \|\| e\.ctrlKey\) && e\.key\.toLowerCase\(\) === 'k'/);
  // Mac-only copy found in the Windows VM goes through thisMachine() (this Mac / this PC / this computer).
  assert.match(js, /Allow \/ Deny dialog on \$\{thisMachine\(\)\}/);
  assert.match(js, /the universal key keeps working only on \$\{thisMachine\(\)\}/);
});

test('a sidebar ::after overlay never re-covers the Settings gear with the window drag area', () => {
  // ::after comes after the sidebar's buttons, so it would take the sidebar's drag area back over them (Pro Terminal bug, 2026-12-02).
  const rules = css.match(/[^{}]*\.sidebar::after\s*\{[^}]*\}/g) || [];
  for (const r of rules) if (/content:\s*""/.test(r)) assert.match(r, /-webkit-app-region:\s*no-drag/, r.trim().slice(0, 80));
  assert.ok(rules.some(r => r.includes('pro-terminal')), 'Pro Terminal sidebar overlay rule found');
});
