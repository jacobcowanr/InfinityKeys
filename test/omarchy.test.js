// Omarchy (Arch + Hyprland) integration: theme colors from every palette Omarchy ships, the two
// config layouts, and Omarchy's own "hide from screen sharing" window rule in both syntaxes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseColorsToml, omarchyTokens, contrast, readOmarchyPalette, omarchyThemeDirs, hyprConfigTarget, hyprRuleText, addHyprRule, hyprRuleInstalled, HYPR_APP_MATCH, startupAppearance } from '../src/core/omarchy.js';
import { THEME_IDS, normalizeAppearance, DYNAMIC_THEMES } from '../src/core/appearance.js';

const FIX = path.join(import.meta.dirname, 'fixtures', 'omarchy');
const palettes = fs.readdirSync(FIX).filter(f => f.endsWith('.toml')).map(f => [f, parseColorsToml(fs.readFileSync(path.join(FIX, f), 'utf8'))]);
const TEXT = ['--text', '--muted', '--dim', '--hi', '--accent-text', '--accent-text-2', '--code-text', '--bad-text'];
const STATUS = ['--ok-rgb', '--bad-rgb', '--warn-rgb', '--nc-rgb', '--info-rgb', '--idle-rgb'];
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ik-omarchy-'));

test('parses Omarchy colors.toml', () => {
  assert.ok(palettes.length >= 20, 'fixtures are the palettes Omarchy ships');
  const p = parseColorsToml('mode = "light"\n# a comment\naccent = "#1E66F5"\nbg = "nope"\nicon_mark = "#8839ef"\n');
  assert.deepEqual(p, { mode: 'light', accent: '#1e66f5', icon_mark: '#8839ef' });
});

test('every Omarchy palette maps to readable tokens (WCAG AA on page and panels)', () => {
  for (const [f, p] of palettes) {
    assert.ok(p.background && p.foreground, `${f} has background and foreground`);
    const t = omarchyTokens(p);
    const hex = (v) => (v.startsWith('#') ? v : `#${v.split(', ').map(n => Number(n).toString(16).padStart(2, '0')).join('')}`);
    for (const k of [...TEXT, ...STATUS]) {
      const worst = Math.min(contrast(hex(t[k]), t['--void']), contrast(hex(t[k]), t['--panel-solid']));
      assert.ok(worst >= 4.5, `${f} ${k} contrast ${worst.toFixed(2)}`);
    }
    assert.ok(contrast(t['--on-accent'], p.accent) >= 4.5, `${f} button text on accent`);
    assert.equal(t['color-scheme'], p.mode === 'light' ? 'light' : 'dark', `${f} light/dark follows the palette`);
    for (const [k, v] of Object.entries(t)) assert.match(v, /^(#[0-9a-f]{6}|\d{1,3}, \d{1,3}, \d{1,3}|\.?\d+(\.\d+)?|light|dark)$/, `${f} ${k} is a plain color/number`);
  }
});

test('the token set matches what every built-in theme defines', () => {
  const css = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'renderer', 'themes.css'), 'utf8');
  const dark = /:root, \[data-theme="dark"\] \{([^}]*)\}/.exec(css)[1];
  const needed = [...dark.matchAll(/(--[a-z0-9-]+):/g)].map(m => m[1]).filter(k => !['--rf'].includes(k));
  const t = omarchyTokens(palettes[0][1]);
  for (const k of needed) assert.ok(k in t, `omarchy tokens define ${k}`);
});

test('reads the active theme from Omarchy 4.x, then 3.x layouts', () => {
  const home = tmp();
  assert.equal(readOmarchyPalette(home), null, 'no Omarchy, no palette');
  const [v4, v3] = omarchyThemeDirs(home);
  fs.mkdirSync(v3, { recursive: true });
  fs.writeFileSync(path.join(v3, 'colors.toml'), 'background = "#000000"\nforeground = "#ffffff"\n');
  assert.equal(readOmarchyPalette(home).source, v3);
  fs.mkdirSync(v4, { recursive: true });
  fs.writeFileSync(path.join(v4, 'colors.toml'), 'mode = "light"\nbackground = "#ffffff"\nforeground = "#000000"\n');
  assert.equal(readOmarchyPalette(home).source, v4, '4.x wins');
  assert.equal(readOmarchyPalette(home).mode, 'light');
});

test('Hyprland rule: Omarchy 4.x Lua config', () => {
  const home = tmp();
  assert.equal(hyprConfigTarget(home), null);
  assert.throws(() => addHyprRule(home), /No Hyprland config/);
  const file = path.join(home, '.config', 'hypr', 'hyprland.lua');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '-- user config\n');
  assert.equal(hyprRuleInstalled(home), false);
  assert.deepEqual(addHyprRule(home), { file, added: true });
  assert.deepEqual(addHyprRule(home), { file, added: false }, 'only added once');
  const txt = fs.readFileSync(file, 'utf8');
  assert.ok(txt.startsWith('-- user config\n'), 'existing config untouched');
  assert.ok(txt.includes('o.window("^(InfinityKeys|infinitykeys|com\\\\.infinitykeys\\\\.app)$", { no_screen_share = true })'), txt);
  assert.equal(hyprRuleInstalled(home), true);
});

test('Hyprland rule: Omarchy 3.x hyprland.conf', () => {
  const home = tmp();
  const file = path.join(home, '.config', 'hypr', 'hyprland.conf');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '# user config\n');
  addHyprRule(home);
  assert.ok(fs.readFileSync(file, 'utf8').includes(`windowrule = no_screen_share on, match:class ${HYPR_APP_MATCH}`));
  assert.match(hyprRuleText('conf'), /^\n# InfinityKeys/);
  for (const id of ['InfinityKeys', 'infinitykeys', 'com.infinitykeys.app']) assert.match(id, new RegExp(HYPR_APP_MATCH));
});

test('omarchy is a saved theme like any other', () => {
  assert.ok(THEME_IDS.includes('omarchy') && DYNAMIC_THEMES.includes('omarchy'));
  assert.equal(normalizeAppearance({ theme: 'omarchy' }).theme, 'omarchy');
});

test('Omarchy is the default until the user picks a theme', () => {
  const fresh = { appearance: { theme: 'system', fontSize: 'm', effects: true, radius: 'normal' } };
  assert.equal(startupAppearance(fresh, true).theme, 'omarchy', 'new vault on Omarchy follows Omarchy');
  assert.equal(startupAppearance(fresh, true).fontSize, 'm', 'other appearance settings kept');
  assert.equal(startupAppearance(undefined, true).theme, 'omarchy', 'locked or missing vault');
  assert.equal(startupAppearance(fresh, false).theme, 'system', 'not on Omarchy');
  assert.equal(startupAppearance({ ...fresh, themePicked: true }, true).theme, 'system', 'a picked theme wins, even System');
  assert.equal(startupAppearance({ appearance: { theme: 'dark' } }, true).theme, 'dark');
});
