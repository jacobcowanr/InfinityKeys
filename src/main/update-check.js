// Public metadata check only. Never downloads or executes an unsigned installer.
import pkg from '../../package.json' with { type: 'json' };

// The bundled package metadata identifies the official repository, not user settings.
const [, repo] = /^git\+https:\/\/github\.com\/([a-zA-Z0-9_-]+\/InfinityKeys)\.git$/.exec(pkg.repository.url) ?? [];
const latestEndpoint = `https://api.github.com/repos/${repo}/releases/latest`;
export const downloadsPage = repo ? `https://github.com/${repo}/releases/latest` : null;
const versionOf = input => {
  const match = /^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.exec(String(input ?? ''));
  return match ? match.slice(1).map(Number) : null;
};

export async function checkWindowsRelease(installedVersion, fetchImpl = fetch) {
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
  const installer = `InfinityKeys.Setup.${version}.exe`;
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
  if (!downloadable) return { status: 'current', message: 'No newer Windows installer is available yet.' };
  return { status: 'available', message: `Version ${version} is available. Download and install it manually.` };
}
