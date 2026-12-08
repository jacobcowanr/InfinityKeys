import test from 'node:test';
import assert from 'node:assert/strict';
import { checkRelease, checkWindowsRelease, installerName } from '../src/main/update-check.js';

const repo = 'https://github.com/jacobcowanr/InfinityKeys';
function official(version, changes = {}) {
  const name = `InfinityKeys.Setup.${version}.exe`;
  return { tag_name: `v${version}`, draft: false, prerelease: false,
    assets: [{ name, state: 'uploaded', size: 10,
      browser_download_url: `${repo}/releases/download/v${version}/${name}` }], ...changes };
}
function serve(data, status = 200) {
  return async (url, opts) => {
    assert.equal(url, 'https://api.github.com/repos/jacobcowanr/InfinityKeys/releases/latest');
    assert.equal(opts.redirect, 'error');
    assert.ok(opts.signal instanceof AbortSignal);
    return new Response(JSON.stringify(data), { status });
  };
}
test('Windows update checks stable versions numerically and never installs them', async () => {
  assert.deepEqual(await checkWindowsRelease('0.3.9', serve(official('0.3.10'))),
    { status: 'available', version: '0.3.10', message: 'Version 0.3.10 is available. Download and install it manually.' });
  assert.equal((await checkWindowsRelease('0.3.10', serve(official('0.3.10')))).status, 'current');
  assert.equal((await checkWindowsRelease('0.4.0', serve(official('0.3.10')))).status, 'current');
});
test('Windows update check rejects unofficial or incomplete release data', async () => {
  for (const changes of [{ draft: true }, { prerelease: true }, { tag_name: 'v0.3.10-beta' }])
    await assert.rejects(checkWindowsRelease('0.3.9', serve(official('0.3.10', changes))), /verify/);
  await assert.rejects(checkWindowsRelease('0.3.9', serve({}, 403)), /Unable to check/);
  const release = official('0.3.10');
  for (const changes of [{ browser_download_url: 'https://unverified.example/file.exe' }, { state: 'starter' }, { size: 0 }]) {
    assert.equal((await checkWindowsRelease('0.3.9', serve({
      ...release, assets: [{ ...release.assets[0], ...changes }],
    }))).status, 'current');
  }
});

test('a cached asset list can be verified with HEAD to the known GitHub URL only', async () => {
  const release = official('0.3.10', { assets: [] });
  const mocked = async (url, opts) => {
    if (opts.method !== 'HEAD') return serve(release)(url, opts);
    assert.equal(url, `${repo}/releases/download/v0.3.10/InfinityKeys.Setup.0.3.10.exe`);
    return { ok: true, url: 'https://release-assets.githubusercontent.com/file' };
  };
  assert.equal((await checkWindowsRelease('0.3.9', mocked)).status, 'available');
});

// Mac and Linux builds are not Developer ID signed, so they get the same notice-only check.
function releaseWith(version, names) {
  return { tag_name: `v${version}`, draft: false, prerelease: false,
    assets: names.map(name => ({ name, state: 'uploaded', size: 10, browser_download_url: `${repo}/releases/download/v${version}/${name}` })) };
}
const assets = [{ platform: 'darwin', arch: 'arm64' }, { platform: 'linux', arch: 'x64', appImage: true },
  { platform: 'linux', arch: 'arm64', appImage: true }, { platform: 'linux', arch: 'x64' }, { platform: 'linux', arch: 'arm64' },
  { platform: 'win32' }].map(t => installerName('0.3.10', t));   // the exact names are pinned in the test above

test('installer names match what the release workflow publishes', () => {
  assert.equal(installerName('0.3.8', { platform: 'win32' }), 'InfinityKeys.Setup.0.3.8.exe');
  assert.equal(installerName('0.3.8', { platform: 'darwin', arch: 'arm64' }), 'InfinityKeys-0.3.8-arm64.dmg');
  assert.equal(installerName('0.3.8', { platform: 'linux', arch: 'x64', appImage: true }), 'InfinityKeys-0.3.8.AppImage');
  assert.equal(installerName('0.3.8', { platform: 'linux', arch: 'arm64', appImage: true }), 'InfinityKeys-0.3.8-arm64.AppImage');
  assert.equal(installerName('0.3.8', { platform: 'linux', arch: 'x64' }), 'infinitykeys_0.3.8_amd64.deb');
  assert.equal(installerName('0.3.8', { platform: 'linux', arch: 'arm64' }), 'infinitykeys_0.3.8_arm64.deb');
  assert.equal(installerName('0.3.8', { platform: 'freebsd' }), null);
});

test('Mac and Linux get a notice when their own installer is in the newer release', async () => {
  const data = releaseWith('0.3.10', assets);
  for (const target of [{ platform: 'darwin', arch: 'arm64' }, { platform: 'linux', arch: 'x64', appImage: true },
    { platform: 'linux', arch: 'arm64', appImage: true }, { platform: 'linux', arch: 'x64' }, { platform: 'linux', arch: 'arm64' }]) {
    const r = await checkRelease('0.3.9', target, serve(data));
    assert.equal(r.status, 'available', JSON.stringify(target));
    assert.equal(r.version, '0.3.10');
  }
  assert.equal((await checkRelease('0.3.10', { platform: 'darwin', arch: 'arm64' }, serve(data))).status, 'current');
});

test('no notice when the newer release lacks this platform\'s installer', async () => {
  const winOnly = releaseWith('0.3.10', ['InfinityKeys.Setup.0.3.10.exe']);
  const mocked = async (url, opts) => (opts.method === 'HEAD' ? { ok: false, url } : serve(winOnly)(url, opts));
  assert.deepEqual(await checkRelease('0.3.9', { platform: 'darwin', arch: 'arm64' }, mocked),
    { status: 'current', message: 'No newer Mac installer is available yet.' });
  assert.deepEqual(await checkRelease('0.3.9', { platform: 'linux', arch: 'x64' }, mocked),
    { status: 'current', message: 'No newer Linux installer is available yet.' });
  // Intel Macs: no x64 dmg is published, so they are never told to download an arm64 build.
  assert.equal((await checkRelease('0.3.9', { platform: 'darwin', arch: 'x64' }, async (u, o) => (o.method === 'HEAD' ? { ok: false, url: u } : serve(releaseWith('0.3.10', assets))(u, o)))).status, 'current');
});
