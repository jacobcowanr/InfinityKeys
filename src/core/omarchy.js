// Omarchy (Arch + Hyprland) integration. Pure functions plus small fs helpers, so tests can run
// them against real Omarchy palettes without a Linux desktop.
//
// Omarchy writes the active theme to a folder that it replaces on every theme change:
//   4.x  ~/.local/state/omarchy/current/theme/colors.toml
//   3.x  ~/.config/omarchy/current/theme/colors.toml
// colors.toml is flat `key = "value"` lines: mode, accent, background, foreground, the ANSI colors, etc.
import fs from 'node:fs';
import path from 'node:path';

/** Folders Omarchy keeps the active theme in, newest layout first. */
export function omarchyThemeDirs(home) {
  return [path.join(home, '.local', 'state', 'omarchy', 'current', 'theme'), path.join(home, '.config', 'omarchy', 'current', 'theme')];
}

/** Parse Omarchy's colors.toml. Only `key = "#rrggbb"` color lines and `mode` are kept. */
export function parseColorsToml(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+#(?![0-9a-fA-F]{3,8}\b).*$/, '').trim();
    const m = /^([a-z_][a-z0-9_]*)\s*=\s*"([^"]*)"$/i.exec(line);
    if (!m) continue;
    const [, key, value] = m;
    if (key === 'mode') { if (value === 'light' || value === 'dark') out.mode = value; continue; }
    const hex = normHex(value);
    if (hex) out[key] = hex;
  }
  return out;
}

/** Read the active Omarchy palette, or null when Omarchy isn't installed (or has no colors yet). */
export function readOmarchyPalette(home, fsi = fs) {
  for (const dir of omarchyThemeDirs(home)) {
    try {
      const p = parseColorsToml(fsi.readFileSync(path.join(dir, 'colors.toml'), 'utf8'));
      if (p.background && p.foreground) return { ...p, source: dir };
    } catch { /* not this layout */ }
  }
  return null;
}

// ---- color math (sRGB, WCAG 2.x contrast)
function normHex(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v || '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map(c => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const toHex = (c) => `#${c.map(x => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, '0')).join('')}`;
const rgbStr = (hex) => rgb(hex).join(', ');
export function mix(a, b, t) { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); }
function lum(hex) { return rgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0); }
export function contrast(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

/** Nudge `fg` toward black or white (whichever contrasts with the backgrounds) until it reads at `min`. */
export function ensureContrast(fg, backgrounds, min = 4.5) {
  const ok = (c) => backgrounds.every(b => contrast(c, b) >= min);
  if (ok(fg)) return fg;
  const bgLum = backgrounds.reduce((s, b) => s + lum(b), 0) / backgrounds.length;
  const target = bgLum > 0.18 ? '#000000' : '#ffffff';
  for (let t = 0.05; t <= 1.0001; t += 0.05) { const c = mix(fg, target, t); if (ok(c)) return c; }
  return target;
}

/**
 * Map an Omarchy palette onto InfinityKeys' theme tokens (the same custom properties every theme
 * in src/renderer/themes.css defines). Text tokens are guaranteed WCAG AA (4.5:1) against both the
 * page and panel colors, whatever palette the user picked.
 */
export function omarchyTokens(p) {
  const light = p.mode ? p.mode === 'light' : lum(p.background) > 0.4;
  const bg = p.background;
  const fg = p.foreground;
  const lighterBg = p.lighter_background || mix(bg, light ? '#000000' : '#ffffff', light ? 0.04 : 0.06);
  const darkBg = p.dark_background || mix(bg, '#000000', light ? 0.05 : 0.25);
  const darkerBg = p.darker_background || mix(bg, '#000000', light ? 0.1 : 0.45);
  const accent = p.accent || p.blue || fg;
  const red = p.red || '#e06c75', green = p.green || '#98c379', yellow = p.yellow || '#e5c07b';
  const blue = p.blue || accent, magenta = p.magenta || accent, cyan = p.cyan || blue;
  // Panels: on dark palettes a step lighter than the page; on light ones Omarchy's lighter_background
  // is usually a touch darker, which reads as a raised card on a light page just as well.
  const panel = light ? mix(bg, '#ffffff', 0.55) : lighterBg;
  const surfaces = [bg, panel];
  const AA = (c) => ensureContrast(c, surfaces);
  const best = (cands, against) => cands.reduce((a, c) => (contrast(c, against) > contrast(a, against) ? c : a));
  const onAccent = best(['#ffffff', '#000000', bg, p.bright_foreground || fg], accent);
  return {
    'color-scheme': light ? 'light' : 'dark',
    '--void': bg, '--bg-base': bg,
    '--panel': panel, '--panel-solid': panel, '--panel-2': p.selection || mix(panel, fg, 0.06),
    '--text': AA(fg),
    '--muted': AA(mix(fg, bg, 0.22)),
    '--dim': AA(p.dark_foreground || mix(fg, bg, 0.35)),
    '--hi': AA(p.bright_foreground || fg),
    '--accent-text': AA(accent), '--accent-text-2': AA(magenta), '--code-text': AA(p.bright_cyan && !light ? p.bright_cyan : cyan),
    '--bad-text': AA(light ? red : (p.bright_red || red)),
    '--on-accent': onAccent,
    '--a1': rgbStr(accent), '--a2': rgbStr(blue), '--a3': rgbStr(magenta), '--a4': rgbStr(cyan),
    '--btn1': rgbStr(accent), '--btn2': rgbStr(accent), '--btn3': rgbStr(accent),
    '--s0': rgbStr(light ? bg : darkerBg), '--s1': rgbStr(light ? darkBg : bg), '--s2': rgbStr(light ? darkerBg : lighterBg),
    '--veil-rgb': rgbStr(bg), '--hl-rgb': '255, 255, 255', '--shadow-rgb': light ? rgbStr(mix(fg, '#000000', 0.4)) : '0, 0, 0',
    // Status colors are also used as text (badges, counts), so they get the same AA guarantee.
    '--ok-rgb': rgbStr(AA(green)), '--bad-rgb': rgbStr(AA(red)), '--bad-fill-rgb': rgbStr(red), '--warn-rgb': rgbStr(AA(yellow)),
    '--nc-rgb': rgbStr(AA(p.orange || yellow)), '--info-rgb': rgbStr(AA(blue)),
    '--idle-rgb': rgbStr(AA(p.dark_foreground || mix(fg, bg, 0.4))), '--total-rgb': rgbStr(AA(p.bright_foreground || fg)),
    '--bad-deep-rgb': rgbStr(light ? mix(red, '#ffffff', 0.75) : mix(red, '#000000', 0.55)),
    '--stars': '0', '--line-a': light ? '.22' : '.16', '--line-strong-a': light ? '.45' : '.32', '--glow-a': '0'
  };
}

/**
 * The appearance to start with. On Omarchy, until the user picks a theme themselves, follow the
 * Omarchy theme (a new vault already stores theme 'system', so "nothing saved" can't be the test).
 */
export function startupAppearance(settings, omarchyDetected) {
  const saved = settings?.appearance;
  if (omarchyDetected && !settings?.themePicked && (!saved || saved.theme === 'system')) return { ...(saved || {}), theme: 'omarchy' };
  return saved;
}

/** The window background to show before the page paints. */
export const omarchyWindowBg = (p) => (p?.background || '#04050b');

// ---- Hyprland: hide the window from screen sharing, the way Omarchy does for 1Password and Bitwarden.
// The app id depends on how the app was packaged and launched, so match every form it can take.
export const HYPR_APP_MATCH = '^(InfinityKeys|infinitykeys|com\\.infinitykeys\\.app)$';
const MARKER = 'InfinityKeys: hide from screen sharing';

/** Where to add the rule: Omarchy 4.x configures Hyprland in Lua, 3.x in hyprland.conf. */
export function hyprConfigTarget(home, fsi = fs) {
  const dir = path.join(home, '.config', 'hypr');
  const lua = path.join(dir, 'hyprland.lua');
  const conf = path.join(dir, 'hyprland.conf');
  if (fsi.existsSync(lua)) return { file: lua, syntax: 'lua' };
  if (fsi.existsSync(conf)) return { file: conf, syntax: 'conf' };
  return null;
}

export function hyprRuleText(syntax) {
  if (syntax === 'lua') return `\n-- ${MARKER} (added by InfinityKeys; delete these lines to undo)\no.window("${HYPR_APP_MATCH.replace(/\\/g, '\\\\')}", { no_screen_share = true })\n`;
  return `\n# ${MARKER} (added by InfinityKeys; delete these lines to undo)\nwindowrule = no_screen_share on, match:class ${HYPR_APP_MATCH}\n`;
}

export const hasHyprRule = (text) => String(text || '').includes(MARKER);

/** Append the rule once. Returns { file, added } — added is false when it was already there. */
export function addHyprRule(home, fsi = fs) {
  const t = hyprConfigTarget(home, fsi);
  if (!t) throw new Error('No Hyprland config found in ~/.config/hypr');
  const cur = fsi.readFileSync(t.file, 'utf8');
  if (hasHyprRule(cur)) return { file: t.file, added: false };
  fsi.appendFileSync(t.file, hyprRuleText(t.syntax));
  return { file: t.file, added: true };
}

export function hyprRuleInstalled(home, fsi = fs) {
  const t = hyprConfigTarget(home, fsi);
  if (!t) return false;
  try { return hasHyprRule(fsi.readFileSync(t.file, 'utf8')); } catch { return false; }
}
