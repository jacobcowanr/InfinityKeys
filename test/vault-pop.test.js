// The Vault page's health banner, glowing stat cards and status-striped rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');

test('the Vault page leads with a health banner and sizes its bar without inline styles', () => {
  assert.match(js, /function vaultHealth\(c\)/);
  assert.match(js, /\$\{vaultHealth\(c\)\}/, 'rendered on the Vault page');
  assert.match(js, /All \$\{plural\(total\)\} healthy/, 'healthy headline');
  assert.match(js, /need\$\{bad === 1/, 'attention headline');
  assert.ok(!/<i class="seg-[^>]*\sstyle="/.test(js), 'bar segments use data-style, not style=, so the CSP allows them');
});

test('stat cards dim at zero and key rows carry a status stripe', () => {
  assert.match(js, /stat-\$\{k\}\$\{k !== 'total' && !\(c\[k\] > 0\) \? ' zero'/);
  assert.match(js, /`st-\$\{esc\(k\.status\?\.state \|\| 'unchecked'\)\}`/);
  assert.match(css, /\.stat\.zero \{ opacity/);
  assert.match(css, /tbody tr\.st-invalid td:first-child/);
  assert.match(css, /\.vh-bad \{ --t: var\(--bad-fill-rgb\)/);
});
