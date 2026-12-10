// Scan the actual final artifact without launching anything inside the image.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { verifyAppFiles } = require('./check-package.cjs');
const { assertNoLeaks } = require('./leak-gate.cjs');

function checkDmg(file) {
  if (process.platform !== 'darwin') throw new Error('Final DMG verification requires macOS.');
  const dmg = path.resolve(file);
  if (!dmg.toLowerCase().endsWith('.dmg') || !fs.statSync(dmg).isFile()) throw new Error('Expected a DMG file.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-dmg-check-'));
  const mount = path.join(dir, 'mount');
  fs.mkdirSync(mount);
  const hdi = args => execFileSync('/usr/bin/hdiutil', args, { timeout: 120_000, stdio: 'pipe' });
  let attached = false;
  try {
    hdi(['attach', dmg, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount]);
    attached = true;
    const apps = fs.readdirSync(mount, { withFileTypes: true }).filter(e => e.isDirectory() && e.name.endsWith('.app'));
    if (apps.length !== 1 || apps[0].name !== 'InfinityKeys.app') throw new Error('Expected exactly one InfinityKeys.app in the DMG root.');
    const contents = path.join(mount, apps[0].name, 'Contents');
    const resources = path.join(contents, 'Resources');
    for (const dir of [contents, resources]) {
      if (!fs.lstatSync(dir).isDirectory()) throw new Error('Expected real Contents and Resources directories.');
    }
    verifyAppFiles(resources);
    return assertNoLeaks(resources);
  } finally {
    // A failed detach must never result in recursive removal through a mount.
    if (attached) hdi(['detach', mount]);
    fs.rmdirSync(mount);
    fs.rmdirSync(dir);
  }
}

if (require.main === module) {
  try {
    if (process.argv.length < 3) throw new Error('Usage: node build/check-dmg.cjs <file.dmg> [file.dmg ...]');
    for (const file of process.argv.slice(2)) {
      const c = checkDmg(file);
      console.log(`Final DMG check passed: ${path.basename(file)} (${c.filesScanned} text files; skipped content: ${c.skippedBinary} binary, ${c.skippedOversize} oversized).`);
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}

module.exports = { checkDmg };
