// Appearance settings: theme + overrides. Validated here so the app, the phone dashboard and
// tests agree on what's allowed. Colors themselves live in src/renderer/themes.css.
export const THEMES = [
  { id: 'system', name: 'System default', note: 'Follows system light or dark' },
  { id: 'dark', name: 'Dark', note: 'Deep-space violet' },
  { id: 'light', name: 'Light', note: 'Soft white and violet' },
  { id: 'steel', name: 'Steel', note: 'Brushed steel, carbon and red' },
  { id: 'dark-red', name: 'Dark & Red', note: 'Black with crimson, red sidebar' },
  { id: 'modern-galaxy', name: 'Modern Galaxy', note: 'Parchment pages, purple-galaxy nav' },
  { id: 'pro-terminal', name: 'Pro Terminal', note: 'Terminal “Pro” style: dark gray, mono' },
  { id: 'colorblind', name: 'Colorblind', note: 'Okabe-Ito colors, shapes and patterns' },
  { id: 'cotton-candy', name: 'Cotton Candy', note: 'Pink and lilac with royal blue and yellow' },
  { id: 'lagoon', name: 'Lagoon', note: 'Deep teal with turquoise' },
  { id: 'matcha', name: 'Matcha', note: 'Forest green, sage and ivory' },
  { id: 'blue-hour', name: 'Blue Hour', note: 'Midnight navy, white and warm yellow' },
  { id: 'daybreak', name: 'Daybreak', note: 'Cream with brick red and mint' },
  { id: 'graphite', name: 'Graphite', note: 'Woven carbon fiber and violet' },
  { id: 'onyx', name: 'Onyx', note: 'Warm charcoal, ivory and brushed copper' },
  { id: 'california-coast', name: 'California Coast', note: 'Sunlit sandstone, Pacific teal and golden poppy' }
];
export const THEME_IDS = THEMES.map(t => t.id);
export const LIGHT_THEMES = ['light', 'modern-galaxy', 'cotton-candy', 'matcha', 'blue-hour', 'daybreak', 'california-coast'];
export const FONT_SIZES = { s: 0.9, m: 1, l: 1.12 };
export const RADII = ['sharp', 'normal', 'round'];
/** Old theme ids that were renamed; saved choices are mapped on read. */
export const LEGACY_THEMES = { 'yellow-white': 'modern-galaxy' };
export const migrateTheme = (t) => LEGACY_THEMES[t] || t;
export const DEFAULT_APPEARANCE = { theme: 'system', fontSize: 'm', effects: true, radius: 'normal' };
/** Optional color overrides. Absent means the theme's own color; null in a patch clears one. */
export const COLOR_KEYS = ['buttonColor', 'linkColor', 'backgroundColor', 'sidebarColor', 'panelColor', 'textColor', 'borderColor'];

/** Clean an appearance patch (merged onto `base`). Throws on values that aren't allowed. */
export function normalizeAppearance(patch = {}, base = DEFAULT_APPEARANCE) {
  const out = { ...DEFAULT_APPEARANCE, ...(base || {}) };
  out.theme = migrateTheme(out.theme);
  if (!THEME_IDS.includes(out.theme)) out.theme = DEFAULT_APPEARANCE.theme;
  if (patch.theme !== undefined) { const t = migrateTheme(patch.theme); if (!THEME_IDS.includes(t)) throw new Error(`Unknown theme "${patch.theme}"`); out.theme = t; }
  if (patch.fontSize !== undefined) { if (!(patch.fontSize in FONT_SIZES)) throw new Error('Font size must be s, m or l'); out.fontSize = patch.fontSize; }
  if (patch.effects !== undefined) out.effects = !!patch.effects;
  if (patch.radius !== undefined) { if (!RADII.includes(patch.radius)) throw new Error('Roundness must be sharp, normal or round'); out.radius = patch.radius; }
  // Keep a legacy design available to its owner when they try a standard color mode.
  const modes = ['system', 'light', 'dark', 'steel', 'colorblind'];
  const saved = migrateTheme(base?.theme);
  const legacy = THEME_IDS.includes(saved) && !modes.includes(saved) ? saved : base?.savedTheme;
  for (const k of Object.keys(out)) if (!Object.hasOwn(DEFAULT_APPEARANCE, k)) delete out[k];
  if (THEME_IDS.includes(legacy) && !modes.includes(legacy) && legacy !== out.theme) out.savedTheme = legacy;
  // Accessibility palette, separate from the base mode so turning it off returns to that mode.
  if (patch.colorblind === undefined ? base?.colorblind === true : !!patch.colorblind) out.colorblind = true;
  for (const k of COLOR_KEYS) {
    const value = patch[k] === undefined ? (base?.[k] ?? (k === 'linkColor' ? base?.accent : null)) : patch[k];
    if (typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)) out[k] = value.toLowerCase();
    else if (patch[k] != null) throw new Error('Expected a six-digit hex color');
  }
  return out;
}

/** Theme actually shown: "system" resolves to light/dark. */
export const effectiveTheme = (a, systemDark) => ((a?.theme || 'system') === 'system' ? (systemDark ? 'dark' : 'light') : a.theme);

/** Window background before the page paints (avoids a flash). */
export const WINDOW_BG = { dark: '#0d1020', light: '#f5f7fc', steel: '#0e0f11', 'dark-red': '#000000', 'modern-galaxy': '#fffdf6', 'pro-terminal': '#1e1e1e', colorblind: '#05060a' , 'cotton-candy': '#fff8fc', 'lagoon': '#081c23', 'matcha': '#cbd7c1', 'blue-hour': '#f8f9fc', 'daybreak': '#fff6eb', 'graphite': '#111315', onyx: '#131110', 'california-coast': '#faf6ee' };
