// Export/import encryption (fake keys only), the "Agent Monitor" rename, Leak Scan inside the Vault page,
// Settings headings, and the theme-colored logo watermark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome, assertMode } from './helpers.js';
import { buildExport, encryptExport, readExport, toDotEnv, importExport, envVarFor, writePrivate, EXPORT_FORMAT } from '../src/core/exporter.js';

const FAST = { kdf: { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } };
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

async function fakeVault() {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const v = new Vault().init();
  v.addKey({ name: 'GitHub token', provider: 'github', secret: 'ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake0001', tags: ['ci'], notes: 'used for n8n' });
  v.addKey({ name: 'GitHub token', provider: 'github', secret: 'ghp_FAKEfakeFAKEfakeFAKEfakeFAKEfake0002', notes: 'used for Claude' });
  v.addKey({ name: 'Groq main', provider: 'groq', secret: 'gsk_FAKE_TEST_VALUE_0003' });
  return v;
}

test('export payload has the recommended shape and unique env vars', async () => {
  const v = await fakeVault();
  const p = buildExport(v.read(), { appVersion: '9.9.9', exportedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(p.format, EXPORT_FORMAT); assert.equal(p.version, 1); assert.equal(p.app.name, 'InfinityKeys'); assert.equal(p.exportedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(p.keys.length, 3);
  for (const k of p.keys) for (const f of ['provider', 'name', 'label', 'note', 'tags', 'envVar', 'value', 'createdAt']) assert.ok(f in k, f);
  assert.deepEqual(p.keys.map(k => k.envVar), ['GITHUB_TOKEN', 'GITHUB_TOKEN_2', 'GROQ_MAIN_API_KEY']);
  assert.equal(p.keys[0].note, 'used for n8n');
  assert.equal(envVarFor({ name: '9 lives' }), 'K_9_LIVES_API_KEY');
});

test('encrypted export round-trips, hides values, and rejects a wrong password or tampering', async () => {
  const v = await fakeVault();
  const p = buildExport(v.read());
  const text = encryptExport(p, 'correct horse battery', FAST);
  const file = JSON.parse(text);
  assert.equal(file.encrypted, true); assert.equal(file.kdf.name, 'scrypt'); assert.equal(file.cipher.name, 'aes-256-gcm'); assert.equal(file.counts.keys, 3);
  assert.ok(!text.includes('ghp_FAKE') && !text.includes('used for n8n'), 'no plaintext secrets or notes');
  const back = readExport(text, 'correct horse battery');
  assert.deepEqual(back.keys.map(k => k.value), p.keys.map(k => k.value));
  assert.throws(() => readExport(text, 'wrong password!!'), /Wrong export password/);
  const tampered = JSON.stringify({ ...file, counts: file.counts, kdf: { ...file.kdf, N: 2 ** 15 } });
  assert.throws(() => readExport(tampered, 'correct horse battery'), /Wrong export password|damaged/);
  assert.throws(() => encryptExport(p, 'short'), /at least 10/);
  assert.throws(() => readExport('{"format":"nope"}', 'x'), /not an InfinityKeys export/);
});

test('import adds only missing keys (encrypted and plain), keeps notes; .env export; files are mode 600', async () => {
  const v = await fakeVault();
  const enc = encryptExport(buildExport(v.read()), 'another long password', FAST);
  const plain = JSON.stringify(buildExport(v.read()));
  const { Vault } = await import('../src/core/vault.js');
  tempHome(); const v2 = new Vault().init();
  v2.addKey({ name: 'Groq main', provider: 'groq', secret: 'gsk_FAKE_TEST_VALUE_0003' });
  const r = importExport(v2, readExport(enc, 'another long password'));
  assert.deepEqual([r.added, r.skipped], [2, 1]);
  assert.ok(v2.read().keys.some(k => k.notes === 'used for Claude'));
  assert.deepEqual([importExport(v2, readExport(plain)).added], [0]);
  const env = toDotEnv(buildExport(v.read()));
  assert.match(env, /^GITHUB_TOKEN=ghp_FAKE/m); assert.match(env, /^GITHUB_TOKEN_2=/m); assert.match(env, /^# used for n8n$/m);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-exp-')), 'out.ikexport.json');
  writePrivate(f, enc);
  assertMode(f, 0o600);
});

test('main wires export/import with a save dialog, confirmation for plain exports, and audit entries', () => {
  const src = read('src/main/main.js');
  assert.match(src, /handle\('export:keys'/); assert.match(src, /handle\('export:import'/);
  assert.match(src, /confirm !== 'EXPORT'/); assert.match(src, /confirmForSensitiveAction\('export every key without encryption'\)/);
  assert.match(src, /showSaveDialog\(win, \{ title: format === 'encrypted'/);
  assert.match(src, /event: 'keys_exported'/); assert.match(src, /event: 'keys_imported'/);
});

test('"Monitor" is renamed to "Agent Monitor" in the UI', () => {
  const html = read('src/renderer/index.html'); const app = read('src/renderer/app.js');
  assert.match(html, /<button data-view="activity">[^\n]*<span data-i18n="Activity">Activity<\/span><\/button>/, 'one Activity nav item');
  assert.match(app, /data-goto="monitor" aria-selected/, 'Agent Monitor is an Activity subtab');
  assert.doesNotMatch(html, /data-i18n="Monitor">Monitor<\/span>/);
  assert.match(app, /<h1 data-i18n="Agent Monitor">Agent Monitor<\/h1>/);
  assert.match(app, /\['monitor', 'Agent Monitor'\]/);
});

test('Security & Diagnostics has a dedicated sidebar entry and shares both existing views', () => {
  const html = read('src/renderer/index.html'); const app = read('src/renderer/app.js');
  assert.match(html, /data-view="leaks".*Security &amp; Diagnostics/);
  assert.match(app, /data-goto="leaks"/);
  assert.match(app, /diagnosticsTabs\('diagnostics'\)/);
  assert.match(app, /diagnosticsTabs\('leaks'\)/);
  assert.ok(app.includes("['leaks', 'Security & Diagnostics › Leak Scan']"));
  assert.ok(app.includes("view === 'diagnostics' ? 'leaks'"));
  const activity = app.slice(app.indexOf('const activityTabs'), app.indexOf('const views'));
  assert.doesNotMatch(activity, /data-goto="diagnostics"/);
});

test('Settings has bold section headings, including "Tailscale Settings" and export', () => {
  const app = read('src/renderer/app.js'); const css = read('src/renderer/styles.css');
  for (const t of ['Appearance', 'General', 'Tailscale Settings', 'Security', 'Export &amp; Import Keys', 'Recovery Backup', 'Git Pre-commit Hook']) assert.ok(app.includes(`'${t}')`), t);
  assert.match(css, /\.settings-sec \.sec-h \{[^}]*font-weight: 800/);
  assert.match(app, /if \(view === 'settings'\) \{ decoratePreviews\(\); loadNetwork\(\); \}/);
});

test('logo watermark sits behind every page, tilted in 3D, and takes its colors from the theme', () => {
  const html = read('src/renderer/index.html'); const css = read('src/renderer/styles.css'); const themes = read('src/renderer/themes.css');
  assert.match(html, /class="ik-watermark" aria-hidden="true"/);
  assert.match(html, /id="ikwm"[\s\S]*class="ik-s1"[\s\S]*class="ik-s2"[\s\S]*class="ik-s3"/);
  assert.match(css, /\.ik-s1 \{ stop-color: rgb\(var\(--a4\)\); \} \.ik-s2 \{ stop-color: rgb\(var\(--a1\)\); \} \.ik-s3 \{ stop-color: rgb\(var\(--a3\)\); \}/);
  assert.match(css, /\.ik-watermark \{ position: fixed;[^}]*display: grid;/, 'the watermark is always shown, on every page');
  assert.ok(!css.includes('data-view="vault"] .ik-watermark'), 'it is no longer vault-only');
  assert.match(css, /\.wm-logo \{[^}]*perspective\(/, 'the mark is tilted in perspective');
  assert.match(css, /\.wm-logo \{[^}]*rotateX\(/);
  assert.match(css, /\.wm-logo \{[^}]*drop-shadow\(0 1px 0/, 'stacked offset shadows extrude the strokes');
  assert.match(css, /html\[data-effects="off"\] \.wm-logo \{ filter: none;/);
  for (const t of ['dark', 'light', 'dark-red', 'modern-galaxy', 'pro-terminal', 'colorblind', 'cotton-candy', 'lagoon', 'matcha', 'blue-hour', 'daybreak', 'graphite', 'onyx', 'california-coast']) {
    const block = themes.split(`[data-theme="${t}"]`)[1] || '';
    for (const v of ['--a1', '--a3', '--a4']) assert.match(block.split('}')[0], new RegExp(`${v}:`), `${t} ${v}`);
  }
  assert.match(read('src/renderer/app.js'), /document\.documentElement\.setAttribute\('data-view', view\)/);
});

test('theme previews are full-window screenshots bundled with the app', () => {
  const app = read('src/renderer/app.js');
  assert.match(app, /assets\/themes\/\$\{id\}\.jpg/);
  for (const id of ['system-light', 'system-dark', 'dark', 'light', 'dark-red', 'modern-galaxy', 'pro-terminal', 'colorblind', 'cotton-candy', 'lagoon', 'matcha', 'blue-hour', 'daybreak', 'graphite', 'onyx', 'california-coast']) {
    assert.ok(fs.existsSync(path.join(root, 'src/renderer/assets/themes', `${id}.jpg`)), `missing preview ${id}.jpg`);
  }
});

test('"Yellow & White" is now "Modern Galaxy", and a saved yellow-white choice migrates', async () => {
  const ap = await import('../src/core/appearance.js');
  assert.ok(ap.THEME_IDS.includes('modern-galaxy') && !ap.THEME_IDS.includes('yellow-white'));
  assert.equal(ap.THEMES.find(t => t.id === 'modern-galaxy').name, 'Modern Galaxy');
  assert.equal(ap.normalizeAppearance({}, { theme: 'yellow-white' }).theme, 'modern-galaxy');
  assert.equal(ap.normalizeAppearance({ theme: 'yellow-white' }).theme, 'modern-galaxy');
  assert.ok(ap.LIGHT_THEMES.includes('modern-galaxy'));
  assert.ok(ap.WINDOW_BG['modern-galaxy']);
  const app = read('src/renderer/app.js'); const boot = read('src/renderer/theme-boot.js'); const themes = read('src/renderer/themes.css');
  assert.match(app, /\['modern-galaxy', 'Modern Galaxy'/); assert.doesNotMatch(app, /Yellow & White/);
  assert.match(boot, /'yellow-white'\) a = Object\.assign\(\{\}, a, \{ theme: 'modern-galaxy' \}\)/);
  assert.match(themes, /\[data-theme="modern-galaxy"\] \{/);
});

test('Pro Terminal is neutral gray/mono with no green accent; Dark & Red is black with a red sidebar', () => {
  const themes = read('src/renderer/themes.css').replace(/\/\*[\s\S]*?\*\//g, ''); const css = read('src/renderer/styles.css'); const main = read('src/main/main.js');
  const blk = (id) => themes.split(`[data-theme="${id}"] {`)[1].split('}')[0];
  const pro = blk('pro-terminal');
  assert.match(pro, /--void: #1e1e1e;/); assert.match(pro, /--text: #f2f2f2;/); assert.match(pro, /--on-accent: #000000;/);
  for (const t of ['--a1', '--a2', '--a3', '--a4', '--btn1', '--btn2', '--btn3']) { const [r, g, b] = pro.match(new RegExp(`${t}: ([^;]+);`))[1].split(',').map(Number); assert.ok(r === g && g === b, `${t} is gray`); }
  assert.match(pro, /--ok-rgb: 37, 188, 36;/); assert.match(pro, /--glow-a: 0;/);
  assert.match(css, /html\[data-vibrancy="on"\]\[data-theme="pro-terminal"\] \.space \{ background: rgba\(30, 30, 30, \.85\); \}/);
  assert.match(main, /win\.setVibrancy\(vibrant \? 'under-window' : null\)/);
  const red = blk('dark-red');
  assert.match(red, /--void: #000000; --bg-base: #000000;/); assert.match(red, /--panel-solid: #141416;/);
  assert.match(css, /\[data-theme="dark-red"\] \.sidebar \{ background: radial-gradient/);
});

test('Pro Terminal sidebar is glossy black with readable nav text', () => {
  const css = read('src/renderer/styles.css');
  assert.match(css, /\[data-theme="pro-terminal"\] \.sidebar \{ position: relative; overflow: hidden;\s*background: linear-gradient\(180deg, rgba\(255, 255, 255, \.08\), rgba\(255, 255, 255, 0\) 40%\), linear-gradient\(180deg, #0a0a0a 0%, #000 100%\)/);
  assert.match(css, /box-shadow: inset -1px 0 0 rgba\(255, 255, 255, \.10\)/);
  // #a8a8a8 (dimmest sidebar text) on the sheen's lightest point (~#1f1f1f) still clears 4.5:1
  const lum = (h) => { const c = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  assert.ok(ratio('#a8a8a8', '#1f1f1f') >= 4.5); assert.ok(ratio('#ffffff', '#3a3a3a') >= 4.5);
});

test('every theme uses the default fonts (no per-theme font overrides)', () => {
  const themes = read('src/renderer/themes.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const defs = [...themes.matchAll(/--(display|text-font|mono):/g)];
  assert.equal(defs.length, 3, 'fonts are defined once, in the shared :root block');
  for (const f of ['src/renderer/styles.css', 'src/remote/app.css']) {
    for (const rule of read(f).split('}')) if (/data-theme/.test(rule)) assert.doesNotMatch(rule, /font-family/, `${f}: ${rule.trim().slice(0, 80)}`);
  }
});
