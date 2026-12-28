// Appearance: settings validation/persistence, every theme defines every token, WCAG AA text contrast,
// and the phone dashboard serves the same themes. No keys involved.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome } from './helpers.js';
import { normalizeAppearance, THEME_IDS, DEFAULT_APPEARANCE, effectiveTheme, WINDOW_BG } from '../src/core/appearance.js';

const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'renderer', 'themes.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
function block(id) {
  const re = id === 'dark' ? /:root, \[data-theme="dark"\] \{([^}]*)\}/ : new RegExp(`\\[data-theme="${id}"\\] \\{([^}]*)\\}`);
  const m = re.exec(css); assert.ok(m, `theme block for ${id}`);
  const vars = {}; for (const [, k, v] of m[1].matchAll(/(--[\w-]+):\s*([^;]+);/g)) vars[k] = v.trim();
  return vars;
}
const toRgb = (v) => { v = v.trim(); if (v.startsWith('#')) { const n = parseInt(v.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; } return v.split(',').map(Number); };
const lum = (c) => { const x = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x[0] + 0.7152 * x[1] + 0.0722 * x[2]; };
const ratio = (a, b) => { const x = lum(toRgb(a)), y = lum(toRgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const TOKENS = ['--void', '--panel-solid', '--text', '--muted', '--dim', '--hi', '--accent-text', '--on-accent', '--a1', '--btn1', '--btn2', '--btn3',
  '--s0', '--s1', '--s2', '--ok-rgb', '--bad-rgb', '--warn-rgb', '--nc-rgb', '--info-rgb', '--idle-rgb', '--total-rgb', '--stars', '--rf'];
const COLOR_THEMES = THEME_IDS.filter(t => t !== 'system');

test('every theme defines every token', () => {
  for (const id of COLOR_THEMES) { const v = block(id); for (const t of TOKENS) assert.ok(v[t] !== undefined, `${id} is missing ${t}`); }
});

test('WCAG AA (4.5:1) for text, status colors and button labels in every theme', () => {
  for (const id of COLOR_THEMES) {
    const v = block(id);
    for (const bg of ['--void', '--panel-solid']) {
      for (const fg of ['--text', '--muted', '--dim', '--hi', '--accent-text', '--ok-rgb', '--bad-rgb', '--warn-rgb', '--nc-rgb', '--info-rgb', '--idle-rgb']) {
        const r = ratio(v[fg], v[bg]); assert.ok(r >= 4.5, `${id}: ${fg} on ${bg} is ${r.toFixed(2)}:1`);
      }
    }
    for (const b of ['--btn1', '--btn2', '--btn3']) { const r = ratio(v['--on-accent'], v[b]); assert.ok(r >= 4.5, `${id}: button text on ${b} is ${r.toFixed(2)}:1`); }
  }
});

test('colorblind theme uses Okabe-Ito colors and adds shapes', () => {
  const v = block('colorblind');
  assert.equal(v['--bad-rgb'], '213, 94, 0'); assert.equal(v['--warn-rgb'], '230, 159, 0'); assert.equal(v['--nc-rgb'], '240, 228, 66');
  assert.match(v['--a2'], /^0, 114, 178$/);
  const styles = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');
  for (const s of ['valid', 'invalid', 'rate_limited', 'no_credits', 'unchecked']) assert.ok(styles.includes(`[data-theme="colorblind"] .badge.s-${s}::before`), `shape for ${s}`);
});

test('appearance validation', () => {
  assert.deepEqual(normalizeAppearance({}), DEFAULT_APPEARANCE);
  assert.equal(DEFAULT_APPEARANCE.theme, 'system');
  const a = normalizeAppearance({ theme: 'pro-terminal', fontSize: 'l', effects: 0, radius: 'sharp', junk: 1 });
  assert.deepEqual(a, { theme: 'pro-terminal', fontSize: 'l', effects: false, radius: 'sharp' });
  assert.throws(() => normalizeAppearance({ theme: 'neon' }), /Unknown theme/);
  assert.throws(() => normalizeAppearance({ fontSize: 'xl' }), /Font size/);
  assert.throws(() => normalizeAppearance({ radius: 'blob' }), /Roundness/);
  // Saved legacy accents are migrated to a link color. Only the new fields are writable.
  assert.ok(!('accent' in DEFAULT_APPEARANCE));
  assert.ok(!('accent' in normalizeAppearance({ accent: '#12ab34' })), 'incoming accent is ignored');
  assert.ok(!('accent' in normalizeAppearance({}, { theme: 'dark', accent: '#12ab34' })), 'a saved accent drops out on read');
  assert.equal(effectiveTheme({ theme: 'system' }, true), 'dark');
  assert.equal(effectiveTheme({ theme: 'system' }, false), 'light');
  assert.equal(effectiveTheme({ theme: 'dark-red' }, false), 'dark-red');
});

test('Onyx is an accepted dark theme and has a matching first-paint background', () => {
  const onyx = normalizeAppearance({ theme: 'onyx' });
  assert.equal(onyx.theme, 'onyx');
  assert.equal(effectiveTheme(onyx, false), 'onyx');
  assert.equal(WINDOW_BG.onyx, block('onyx')['--void']);
});

test('appearance persists in the vault settings and old vaults get the default', async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const v = new Vault().init();
  assert.deepEqual(v.getSettings().appearance, DEFAULT_APPEARANCE);
  v.updateSettings({ appearance: normalizeAppearance({ theme: 'onyx', radius: 'round' }, v.getSettings().appearance) });
  assert.equal(new Vault().getSettings().appearance.theme, 'onyx');
  assert.equal(new Vault().getSettings().appearance.radius, 'round');
});

test('renderer loads all saved themes before first paint without preset previews', () => {
  const html = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes('themes.css') && head.includes('<script src="theme-boot.js"></script>'), 'theme boot runs synchronously in <head>');
  const app = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const boot = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'renderer', 'theme-boot.js'), 'utf8');
  for (const id of THEME_IDS) assert.ok(boot.includes(`'${id}'`), `saved theme ${id}`);
  assert.doesNotMatch(app, /class="theme-card"/);
  assert.match(app, /aria-labelledby="label-/);
  const remote = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'remote', 'index.html'), 'utf8');
  assert.ok(remote.includes('/ui/themes.css') && remote.includes('/ui/theme-boot.js'), 'phone dashboard uses the same themes');
});


test('appearance preserves legacy colors and designs and rejects arbitrary CSS', () => {
  const migrated = normalizeAppearance({ theme: 'light' }, { theme: 'onyx', accent: '#FFCC12' });
  assert.equal(migrated.linkColor, '#ffcc12');
  assert.equal(migrated.savedTheme, 'onyx');
  assert.throws(() => normalizeAppearance({ buttonColor: 'url(https://example.com)' }), /hex color/);
  assert.throws(() => normalizeAppearance({ linkColor: ['#ff00ff'] }), /hex color/);
  const both = normalizeAppearance({ buttonColor: '#abcdff' }, migrated);
  assert.equal(both.linkColor, '#ffcc12');
  assert.equal(both.buttonColor, '#abcdff');
  assert.equal(both.savedTheme, 'onyx');
  const cleared = normalizeAppearance({ linkColor: null, buttonColor: null, theme: 'onyx' }, both);
  assert.deepEqual(cleared, { ...DEFAULT_APPEARANCE, theme: 'onyx' });
});
