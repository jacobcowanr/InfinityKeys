// The accent-colour picker was removed from Appearance; nothing should bring it back by accident.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('Appearance has no accent-colour controls, handler or first-paint plumbing', () => {
  const js = read('src/renderer/app.js'), boot = read('src/renderer/theme-boot.js'), css = read('src/renderer/styles.css');
  assert.ok(!/Accent color|appAccent|data-key="accent"|ACCENTS/.test(js), 'no accent picker in the Appearance panel');
  assert.ok(!/\.swatch/.test(css), 'swatch styles are gone');
  assert.ok(!/accent:|hexRgb\(a\.accent/.test(boot), 'the boot script no longer reads an accent');
  assert.match(js, /Text size and corners below apply on top of any theme/);
  assert.match(js, /Text size/); assert.match(js, /Corners/); assert.match(js, /Background effects/);
});
