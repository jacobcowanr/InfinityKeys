// Called by electron-builder before signing. Builds platform helpers from tracked source.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

function packWindowsHello(context) {
  if (process.platform !== 'win32') throw new Error('Windows packages require a Windows build host and Windows SDK to build Hello.');
  const arch = require('builder-util').Arch[context.arch];
  if (arch !== 'x64' && arch !== 'arm64') throw new Error('Unsupported Windows architecture for Hello');
  const electron = require('electron/package.json').version;
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-windows-hello-'));
  try {
    for (const name of ['binding.gyp', 'hello.cc']) fs.copyFileSync(path.join(__dirname, 'windows-hello', name), path.join(stage, name));
    execFileSync(process.execPath, [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild',
      '--directory=' + stage, '--target=' + electron, '--arch=' + arch,
      '--dist-url=https://electronjs.org/headers'], { stdio: 'inherit' });
    fs.copyFileSync(path.join(stage, 'build', 'Release', 'infinitykeys_hello.node'),
      path.join(context.appOutDir, 'resources', 'infinitykeys-hello.node'));
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

module.exports = async function packNative(context) {
  if (context.electronPlatformName === 'win32') return packWindowsHello(context);
  if (context.electronPlatformName !== 'darwin') return;
  const resources = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources');
  execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang', '-O2', '-fobjc-arc', '-arch', 'arm64', '-arch', 'x86_64',
    '-mmacosx-version-min=12.0', '-framework', 'Foundation', '-framework', 'CoreGraphics',
    '-framework', 'ImageIO', '-framework', 'Vision', '-framework', 'CoreML', path.join(__dirname, 'image-text.m'),
    '-o', path.join(resources, 'infinitykeys-image-text')], { stdio: 'inherit' });
};
