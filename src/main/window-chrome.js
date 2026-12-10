// The window frame on each platform. Pure, so it is tested.
// Windows matches the Mac: the title bar and menu bar are hidden, the sidebar runs to the top,
// and minimize, maximize and close sit on the page itself.
import { LIGHT_THEMES } from '../core/appearance.js';

const ACRYLIC_BUILD = 22621;   // Windows 11 22H2, the first with window background materials

export function titleBarOverlay(theme) {
  return { color: '#00000000', symbolColor: LIGHT_THEMES.includes(theme) ? '#1b1b1f' : '#ffffff', height: 32 };
}

export function windowChrome(platform, theme) {
  if (platform === 'darwin') return { titleBarStyle: 'hiddenInset' };
  if (platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: titleBarOverlay(theme) };
  return { titleBarStyle: 'default' };
}

/** Pro Terminal is see-through, like Terminal's Pro profile. null = solid. */
export function translucency({ platform, release, theme, effects }) {
  if (theme !== 'pro-terminal' || effects === false) return null;
  if (platform === 'darwin') return 'vibrancy';
  if (platform === 'win32' && Number(String(release).split('.')[2]) >= ACRYLIC_BUILD) return 'acrylic';
  return null;
}
