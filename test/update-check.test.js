import test from 'node:test';
import assert from 'node:assert/strict';
import { checkWindowsRelease } from '../src/main/update-check.js';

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
    { status: 'available', message: 'Version 0.3.10 is available. Download and install it manually.' });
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
