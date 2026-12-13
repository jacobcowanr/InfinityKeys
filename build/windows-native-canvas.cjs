// Cross-building Windows on x64 does not install the ARM64 optional canvas package.
// Stage only the exact lockfile-pinned native package needed by the target.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const tar = require('tar');

const TARGETS = { x64: 0x8664, arm64: 0xaa64 };
function names(arch) {
  assert.ok(Object.hasOwn(TARGETS, arch), 'Unsupported Windows canvas architecture');
  return { packageName: `@napi-rs/canvas-win32-${arch}-msvc`, binary: `skia.win32-${arch}-msvc.node` };
}
function verifyWindowsCanvas(modules, arch, version) {
  const { packageName, binary } = names(arch);
  const folder = path.join(modules, packageName);
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'package.json'), 'utf8'));
  assert.equal(manifest.name, packageName);
  assert.equal(manifest.main, binary);
  if (version) assert.equal(manifest.version, version);
  const bin = path.join(folder, binary);
  assert.ok(fs.lstatSync(bin).isFile(), 'Windows canvas binding must be a regular file');
  const fd = fs.openSync(bin, 'r');
  try {
    const dos = Buffer.alloc(64);
    assert.equal(fs.readSync(fd, dos, 0, dos.length, 0), dos.length);
    assert.equal(dos.readUInt16LE(0), 0x5a4d);
    const off = dos.readUInt32LE(0x3c);
    assert.ok(off >= 64 && off <= 1024 * 1024);
    const pe = Buffer.alloc(6);
    assert.equal(fs.readSync(fd, pe, 0, pe.length, off), pe.length);
    assert.equal(pe.readUInt32LE(0), 0x4550);
    assert.equal(pe.readUInt16LE(4), TARGETS[arch], 'Windows canvas PE machine must match the package');
  } finally { fs.closeSync(fd); }
}

async function ensureWindowsCanvas(resources, arch, lock, fetchImpl = fetch) {
  const { packageName, binary } = names(arch);
  const modules = path.join(resources, 'app', 'node_modules');
  const dst = path.join(modules, packageName);
  const wrapper = lock.packages?.['node_modules/@napi-rs/canvas'];
  const pkg = lock.packages?.[`node_modules/${packageName}`];
  assert.ok(pkg && pkg.version === wrapper?.optionalDependencies?.[packageName], 'Missing or mismatched canvas lockfile entry');
  const packagedWrapper = JSON.parse(fs.readFileSync(path.join(modules, '@napi-rs/canvas/package.json'), 'utf8'));
  assert.equal(packagedWrapper.version, wrapper.version);
  if (fs.existsSync(dst)) {
    verifyWindowsCanvas(modules, arch, pkg.version);
    return 'already packaged';
  }
  const host = new URL(pkg.resolved);
  assert.equal(host.origin, 'https://registry.npmjs.org');
  assert.ok(/^sha512-[A-Za-z0-9+/=]+$/.test(pkg.integrity), 'Missing pinned SHA-512 for canvas native package');
  const r = await fetchImpl(host.href, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`Could not fetch locked Windows canvas binding (HTTP ${r.status})`);
  const tgz = Buffer.from(await r.arrayBuffer());
  assert.equal('sha512-'+createHash('sha512').update(tgz).digest('base64'), pkg.integrity, 'Windows canvas archive integrity mismatch');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-canvas-check-'));
  try {
    const archive = path.join(tmp, 'locked.tgz');
    const stageModules = path.join(tmp, 'node_modules');
    const stage = path.join(stageModules, packageName);
    fs.mkdirSync(stage,{recursive:true});
    fs.writeFileSync(archive,tgz);
    const wanted = new Set(['package.json',binary,'LICENSE','LICENSE-MIT','NOTICE','README.md']);
    await tar.x({ file: archive, cwd: stage, strip: 1, strict: true, filter(n, e) {
      return e.type === 'File' && n.startsWith('package/') && wanted.has(n.slice('package/'.length));
    }});
    verifyWindowsCanvas(stageModules, arch, pkg.version);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(stage, dst, { recursive: true, errorOnExist: true, force: false });
    verifyWindowsCanvas(modules, arch, pkg.version);
    return 'staged from verified lockfile archive';
  } finally { fs.rmSync(tmp, { recursive:true, force:true }); }
}

module.exports = { ensureWindowsCanvas, verifyWindowsCanvas };
