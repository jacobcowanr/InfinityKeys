// Home keeps the health summary. Vault keeps the list and the issue queue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');

test('only Home draws a health bar and uses CSP-safe segment sizes', () => {
  const home = js.slice(js.indexOf('  home() {'), js.indexOf('  vault() {'));
  const vault = js.slice(js.indexOf('  vault() {'), js.indexOf('  tokens() {'));
  assert.match(home, /class="vh-bar"/);
  assert.doesNotMatch(vault, /vaultHealth|vh-bar|cards-vault/);
  assert.match(vault, /id="vaultIssues"/);
  assert.match(vault, /id="vaultOther"/);
  assert.doesNotMatch(home, /<i class="seg-[^>]*\sstyle="/);
});

test('key cards retain a status stripe', () => {
  assert.match(js, /` ?st-\$\{esc\(k\.status\?\.state \|\| 'unchecked'\)\}`/);
  assert.match(css, /\.keycard\.st-invalid/);
});
