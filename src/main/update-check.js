// Public metadata check only. Never downloads or executes an unsigned installer.
import pkg from '../../package.json' with { type: 'json' };

// The bundled package metadata identifies the official repository, not user settings.
const [, repo] = /^git\+https:\/\/github\.com\/([a-zA-Z0-9_-]+\/InfinityKeys)\.git$/.exec(pkg.repository.url) ?? [];
const latestEndpoint = `https://api.github.com/repos/${repo}/releases/latest`;
export const downloadsPage = repo ? `https://github.com/${repo}/releases/latest` : null;
/** The Store's own "downloads and updates" page, for installs that came from the Microsoft Store. */
export const storeUpdatesPage = 'ms-windows-store://downloadsandupdates';

/**
 * Who updates this install: 'store' (the Microsoft Store), 'auto' (a signed Mac build updates itself),
 * 'notice' (the person is told when a release is out) or 'dev' (running from source).
 */
export function updateSource({ packaged, platform, windowsStore, signed }) {
  if (windowsStore) return 'store';
  if (!packaged) return 'dev';
  return platform === 'win32' || !signed() ? 'notice' : 'auto';
}

/** The page the update button opens, or null when there is nothing to open. */
export function updatePage(source, status) {
  if (source === 'store') return storeUpdatesPage;
  return status === 'available' ? downloadsPage : null;
}

const versionOf = input => {
  const match = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(String(input ?? ''));
  return match ? match.slice(1).map(Number) : null;
};

const LABEL = { win32: 'Windows', darwin: 'Mac', linux: 'Linux' };

/** The release asset this install would be updated from, named as electron-builder names it. */
export function installerName(version, { platform, arch = 'x64', appImage = false } = {}) {
  const arm = arch === 'arm64';
  if (platform === 'win32') return `InfinityKeys.Setup.${version}.exe`;
  if (platform === 'darwin') return `InfinityKeys-${version}${arm ? '-arm64' : ''}.dmg`;
  if (platform === 'linux') return appImage
    ? `InfinityKeys-${version}${arm ? '-arm64' : ''}.AppImage`
    : `infinitykeys_${version}_${arm ? 'arm64' : 'amd64'}.deb`;
  return null;
}

/** Windows keeps its original entry point; it is checkRelease for win32. */
export function checkWindowsRelease(installedVersion, fetchImpl = fetch) {
  return checkRelease(installedVersion, { platform: 'win32' }, fetchImpl);
}

/**
 * Is a newer stable release out with an installer for this platform? Reads the public
 * latest-release metadata only; it never downloads or runs anything. The person installs it.
 */
export async function checkRelease(installedVersion, target = {}, fetchImpl = fetch) {
  if (!repo) throw new Error('Invalid bundled InfinityKeys repository.');
  const current = versionOf(installedVersion);
  if (!current) throw new Error('Unknown InfinityKeys version.');
  const response = await fetchImpl(latestEndpoint, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'InfinityKeys' },
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Unable to check for updates. Try again later.');
  const release = await response.json();
  const latest = versionOf(release?.tag_name);
  if (!latest || release.draft !== false || release.prerelease !== false)
    throw new Error('Unable to verify the latest release.');
  const diff = latest.map((part, i) => part - current[i]).find(n => n !== 0) ?? 0;
  if (diff <= 0) return { status: 'current', message: 'You are on the latest version.' };
  const version = latest.join('.');
  const installer = installerName(version, target);
  const label = LABEL[target.platform];
  if (!installer || !label) throw new Error('Updates are not checked on this platform.');
  const expectedUrl = `https://github.com/${repo}/releases/download/${release.tag_name}/${installer}`;
  if (!Array.isArray(release.assets)) throw new Error('Unable to verify release downloads.');
  const asset = release.assets.find(row => row?.name === installer);
  let downloadable = asset?.state === 'uploaded' && asset.browser_download_url === expectedUrl && asset.size > 0;
  if (!asset) {
    // Immediately after publication GitHub can serve a release with a cached,
    // incomplete asset list. Probe only our derived official link, without downloading.
    const probe = await fetchImpl(expectedUrl, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    downloadable = probe.ok && (
      probe.url === expectedUrl || /^https:\/\/(release-assets|objects)\.githubusercontent\.com\//.test(probe.url)
    );
  }
  if (!downloadable) return { status: 'current', message: `No newer ${label} installer is available yet.` };
  return { status: 'available', version, message: `Version ${version} is available. Download and install it manually.` };
}
