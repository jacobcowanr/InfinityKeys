// Called by electron-builder before signing. Builds a universal helper from source on macOS.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

module.exports = async function packNative(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const resources = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources');
  execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang', '-O2', '-fobjc-arc', '-arch', 'arm64', '-arch', 'x86_64',
    '-mmacosx-version-min=12.0', '-framework', 'Foundation', '-framework', 'CoreGraphics',
    '-framework', 'ImageIO', '-framework', 'Vision', '-framework', 'CoreML', path.join(__dirname, 'image-text.m'),
    '-o', path.join(resources, 'infinitykeys-image-text')], { stdio: 'inherit' });
};
