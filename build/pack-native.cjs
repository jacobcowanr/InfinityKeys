// Called by electron-builder before signing. Builds platform helpers from tracked source.
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { verifyAppFiles } = require('./check-package.cjs');
const { assertNoLeaks } = require('./leak-gate.cjs');
const { ensureWindowsCanvas } = require('./windows-native-canvas.cjs');

async function fetchElectronBuildInput(base, name, digests) {
  const response = await fetch(base + name, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Could not download Electron build input: ${name} (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digests && (!digests.has(name) || createHash('sha256').update(bytes).digest('hex') !== digests.get(name)))
    throw new Error(`Electron build input checksum mismatch: ${name}`);
  return bytes;
}

async function packWindowsHello(context) {
  if (process.platform !== 'win32') throw new Error('Windows packages require a Windows build host and Windows SDK to build Hello.');
  const arch = require('builder-util').Arch[context.arch];
  if (arch !== 'x64' && arch !== 'arm64') throw new Error('Unsupported Windows architecture for Hello');
  const electron = require('electron/package.json').version;
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-windows-hello-'));
  try {
    // Stage the checked headers explicitly. node-gyp's streaming tar handling
    // fails with the currently locked tar version; use Windows' bundled tar.
    const base = `https://artifacts.electronjs.org/headers/dist/v${electron}/`;
    const manifest = (await fetchElectronBuildInput(base, 'SHASUMS256.txt')).toString('utf8');
    const digests = new Map(manifest.split(/\r?\n/).flatMap(line => {
      const match = /^([a-f0-9]{64})\s+\*?(\S+)$/.exec(line);
      return match ? [[match[2], match[1]]] : [];
    }));
    const archive = `node-v${electron}-headers.tar.gz`;
    const root = path.join(stage, 'headers');
    fs.mkdirSync(path.join(root, 'Release'), { recursive: true });
    fs.writeFileSync(path.join(stage, archive), await fetchElectronBuildInput(base, archive, digests));
    fs.writeFileSync(path.join(root, 'Release', 'node.lib'), await fetchElectronBuildInput(base, `win-${arch}/node.lib`, digests));
    execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'),
      ['-xzf', path.join(stage, archive), '--strip-components', '1', '-C', root], { stdio: 'inherit' });
    for (const name of ['binding.gyp', 'hello.cc']) fs.copyFileSync(path.join(__dirname, 'windows-hello', name), path.join(stage, name));
    execFileSync(process.execPath, [require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild',
      '--directory=' + stage, '--target=' + electron, '--arch=' + arch,
      '--nodedir=' + root, '--dist-url=https://electronjs.org/headers'], { stdio: 'inherit' });
    fs.copyFileSync(path.join(stage, 'build', 'Release', 'infinitykeys_hello.node'),
      path.join(context.appOutDir, 'resources', 'infinitykeys-hello.node'));
  } finally { fs.rmSync(stage, { recursive: true, force: true }); }
}

module.exports = async function packNative(context) {
  const platform = context.electronPlatformName;
  const resources = platform === 'darwin'
    ? path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources');
  verifyAppFiles(resources);
  if (platform === 'win32') {
    const arch = require('builder-util').Arch[context.arch];
    const lock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8'));
    const staged = await ensureWindowsCanvas(resources, arch, lock);
    console.log(`  • Windows ${arch} PDF canvas binding ${staged}`);
    await packWindowsHello(context);
  }
  if (platform === 'darwin') execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang', '-O2', '-fobjc-arc', '-arch', 'arm64', '-arch', 'x86_64',
    '-mmacosx-version-min=12.0', '-framework', 'Foundation', '-framework', 'CoreGraphics',
    '-framework', 'ImageIO', '-framework', 'Vision', '-framework', 'CoreML', path.join(__dirname, 'image-text.m'),
    '-o', path.join(resources, 'infinitykeys-image-text')], { stdio: 'inherit' });
  const { filesScanned, skippedBinary, skippedOversize } = assertNoLeaks(resources);
  console.log(`  • leak gate passed (${filesScanned} text files; skipped content: ${skippedBinary} binary, ${skippedOversize} oversized)`);
};
