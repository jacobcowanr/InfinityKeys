// Build each Linux target with its own npm optional native dependencies.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const targets = [
  { arch: 'x64', stage: 'linux-unpacked', deb: 'amd64', imageSuffix: '', machine: 0x3e },
  { arch: 'arm64', stage: 'linux-arm64-unpacked', deb: 'arm64', imageSuffix: '-arm64', machine: 0xb7 },
];

function verifyCanvas(moduleDir, target) {
  const file = path.join(moduleDir, '@napi-rs', 'canvas-linux-' + target.arch + '-gnu',
    'skia.linux-' + target.arch + '-gnu.node');
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const header = Buffer.alloc(20);
    if (fs.readSync(fd, header) !== header.length ||
        !header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) ||
        header[4] !== 2 || header[5] !== 1 || header.readUInt16LE(18) !== target.machine) {
      throw new Error('not a matching 64-bit little-endian ELF');
    }
  } catch (error) {
    throw new Error('Invalid Linux ' + target.arch + ' canvas binding: ' + file + ' (' + error.message + ')');
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function build() {
  if (process.platform !== 'linux') throw new Error('Run Linux release packaging on a Linux build host.');
  const cwd = path.resolve(__dirname, '..');
  const run = (command, args) => execFileSync(command, args, { cwd, stdio: 'inherit' });
  const { version, name, build: { productName } } = require('../package.json');
  for (const target of targets) {
    run('npm', ['ci', '--include=optional', '--os=linux', '--cpu=' + target.arch, '--libc=glibc']);
    verifyCanvas(path.join(cwd, 'node_modules'), target);
    // Keep the target-specific optional modules installed by npm above.
    run('npx', ['--no-install', 'electron-builder', '--linux', '--' + target.arch,
      '--publish', 'never', '-c.nativeModules.npmRebuild=false']);
    verifyCanvas(path.join(cwd, 'dist', target.stage, 'resources', 'app', 'node_modules'), target);
    const assets = [productName + '-' + version + target.imageSuffix + '.AppImage',
      name + '_' + version + '_' + target.deb + '.deb'];
    for (const asset of assets) {
      const stat = fs.statSync(path.join(cwd, 'dist', asset));
      if (!stat.isFile() || !stat.size) throw new Error('Missing or empty Linux installer: ' + asset);
    }
    console.log('Verified Linux ' + target.arch + ' staged native canvas binding and both installer files.');
  }
}

if (require.main === module) build();
module.exports = { targets, verifyCanvas };
