// Run on the x64 Windows build runner. Check both architecture headers and load
// x64 in the actual packaged Electron runtime. Never prompt or touch a real vault.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const { verifyWindowsCanvas } = require('../windows-native-canvas.cjs');

const payloads = fs.readdirSync('dist').map(dir => path.join('dist', dir))
  .filter(dir => fs.existsSync(path.join(dir, 'resources', 'app', 'data')));
const machines = new Map();
for (const dir of payloads) {
  const resources = path.resolve(dir, 'resources');
  const addon = path.join(resources, 'infinitykeys-hello.node');
  assert.ok(fs.statSync(path.join(resources, 'infinitykeys-tray.png')).size > 0, 'Windows tray icon is packaged');
  const image = fs.readFileSync(addon);
  assert.equal(image.readUInt16LE(0), 0x5a4d);
  const pe = image.readUInt32LE(0x3c);
  assert.equal(image.readUInt32LE(pe), 0x4550);
  const machine = image.readUInt16LE(pe + 4);
  assert.ok(machine === 0x8664 || machine === 0xaa64);
  verifyWindowsCanvas(path.join(resources, 'app', 'node_modules'), machine === 0x8664 ? 'x64' : 'arm64');
  const exe = path.resolve(dir, 'InfinityKeys.exe');
  const electron = fs.readFileSync(exe);
  assert.equal(machine, electron.readUInt16LE(electron.readUInt32LE(0x3c) + 4), 'addon matches executable architecture');
  assert.deepEqual(fs.readdirSync(path.join(resources, 'app', 'data')).sort(), ['models-catalog.json','pricing.json','providers.json','storage.json']);
  machines.set(machine, { exe, addon });
}
assert.equal(machines.size, 2, 'Windows build must contain x64 and ARM64 Hello addons');
const { exe, addon } = machines.get(0x8664);
const js = `(async()=>{if (await require(${JSON.stringify(addon)}).verify(1n) !== false) process.exitCode = 1})().catch(()=>{process.exitCode=1})`;
const check = spawnSync(exe, ['-e', js], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 15_000, stdio: 'inherit', windowsHide: true });
assert.equal(check.status, 0, 'packaged addon loads and rejects an invalid app window');
console.log('Both Windows Hello architectures verified; x64 loaded in packaged Electron.');
if (process.env.GITHUB_ACTIONS === 'true') {
  execFileSync(process.execPath, [path.join(__dirname, 'smoke-x64.cjs'), exe], { timeout: 150_000, stdio: 'inherit', windowsHide: true });
}
