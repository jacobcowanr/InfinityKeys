import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { trustedDesktopSender } from '../src/main/policy.js';

const require = createRequire(import.meta.url);
const { forbiddenPackageEntry, verifyAppFiles } = require('../build/check-package.cjs');
const releaseWorkflow = fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
function releaseJob(name) {
  const match = releaseWorkflow.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][\\w-]*:|(?![\\s\\S]))`, 'm'));
  assert.ok(match, `missing ${name} job`);
  return match[0];
}

test('release package check excludes local vault artifacts and debugging maps, not runtime files', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-package-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'app');
  fs.mkdirSync(app);
  assert.throws(() => verifyAppFiles(dir), /Cannot verify/);
  fs.writeFileSync(path.join(app, 'package.json'), '{}');
  fs.writeFileSync(path.join(app, 'pdf.worker.mjs'), '');
  assert.doesNotThrow(() => verifyAppFiles(dir));
  for (const name of ['.env', '.env.local', '.infinitykeys', 'MASTER.KEY', 'vault.enc', 'snapshot.ikbackup', 'vault.ikexport.json', 'Debug-Plaintext.json', 'bundle.js.map']) {
    assert.equal(forbiddenPackageEntry(name), true, name);
    const nested = path.join(app, 'nested');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, name), '');
    assert.throws(() => verifyAppFiles(dir), /Unexpected staged package file/);
    fs.unlinkSync(path.join(nested, name));
  }
});


test('privileged desktop IPC is limited to the current top-level application page', () => {
  const url = 'file:///synthetic/renderer/index.html';
  const frame = { url };
  const contents = { mainFrame: frame };
  const event = { sender: contents, senderFrame: frame };
  assert.equal(trustedDesktopSender(event, contents, url), true);
  assert.equal(trustedDesktopSender(event, undefined, url), false);
  assert.equal(trustedDesktopSender({ ...event, sender: {} }, contents, url), false);
  assert.equal(trustedDesktopSender({ ...event, senderFrame: { url } }, contents, url), false);
  assert.equal(trustedDesktopSender({ ...event, senderFrame: null }, contents, url), false);
  assert.equal(trustedDesktopSender(event, contents, 'file:///synthetic/other.html'), false);
});

test('release package check rejects credential, private-key and retired integration filenames', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-package-credentials-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'app');
  const nested = path.join(app, 'nested');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(app, 'package.json'), '{}');
  const forbidden = [
    '.npmrc', '.pypirc', '.netrc',
    'id_rsa', 'id_rsa.pub', 'id_ed25519', 'id_ed25519.pub',
    'rootCA.PEM', 'signing.p12', 'signing.pfx',
    'composio', 'composio.json', 'Composio.config'
  ];
  for (const name of forbidden) {
    assert.equal(forbiddenPackageEntry(name), true, name);
    const file = path.join(nested, name);
    fs.writeFileSync(file, '');
    assert.throws(() => verifyAppFiles(dir), new RegExp(`Unexpected staged package file.*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), name);
    fs.unlinkSync(file);
  }
  for (const name of ['pdf.worker.mjs', 'composer.json']) {
    assert.equal(forbiddenPackageEntry(name), false, name);
    fs.writeFileSync(path.join(nested, name), '');
  }
  assert.doesNotThrow(() => verifyAppFiles(dir));
});

test('release build jobs are read-only and every action is pinned to a full commit SHA', () => {
  for (const name of ['build', 'store']) {
    const job = releaseJob(name);
    assert.match(job, /^    permissions:\n      contents: read$/m, `${name} permissions`);
  }
  const actionLines = releaseWorkflow.split('\n').filter(line => /^\s*-?\s*uses:/.test(line));
  assert.ok(actionLines.length >= 8);
  for (const line of actionLines) assert.match(line, /@[0-9a-f]{40}(?:\s*#.*)?$/, line);
  assert.match(releaseJob('build'), /if-no-files-found: error/);
  assert.doesNotMatch(releaseWorkflow, /if-no-files-found: warn/);
});

test('publish downloads only desktop artifacts and requires every installer type', () => {
  const publish = releaseJob('publish');
  for (const name of ['macOS', 'Windows', 'Linux']) {
    assert.match(publish, new RegExp(`name: InfinityKeys-${name}$`, 'm'), `${name} artifact download`);
  }
  assert.doesNotMatch(publish, /InfinityKeys-MicrosoftStore/);
  assert.doesNotMatch(publish, /pattern:\s*InfinityKeys-/);
  for (const extension of ['.dmg', '.zip', '.exe', '.AppImage', '.deb']) assert.ok(publish.includes(extension), extension);
  assert.match(publish, /a\.size > 0/);
  assert.match(publish, /Missing or empty required/);
});

test('publish generates integrity manifests without checkout or project code', () => {
  const publish = releaseJob('publish');
  const withoutComments = publish.replace(/#.*$/gm, '');
  assert.doesNotMatch(withoutComments, /actions\/checkout/);
  assert.doesNotMatch(withoutComments, /\bnpm\s+(?:ci|install|run|test)\b/);
  assert.doesNotMatch(withoutComments, /node\s+(?:build|scripts|src)\//);
  for (const token of ['SHA256SUMS.txt', 'release-manifest.json', 'version', 'filename', 'size', 'sha256', 'platform', 'arch']) {
    assert.ok(publish.includes(token), token);
  }
  assert.match(publish, /node <<'NODE'/);
  assert.match(publish, /draft: true/);
});

test('publish manifest script verifies installers and hashes every release asset', t => {
  const match = releaseWorkflow.match(/node <<'NODE'\n([\s\S]*?)\n\s*NODE/);
  assert.ok(match, 'inline publish script');
  const script = match[1].split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-release-manifest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const release = path.join(dir, 'release');
  fs.mkdirSync(release);
  const scriptFile = path.join(dir, 'publish.cjs');
  fs.writeFileSync(scriptFile, script);
  const fixtures = [
    'InfinityKeys-1.2.3-arm64.dmg', 'InfinityKeys-1.2.3-arm64.dmg.blockmap',
    'InfinityKeys-1.2.3-arm64-mac.zip', 'InfinityKeys-1.2.3-arm64-mac.zip.blockmap',
    'InfinityKeys.Setup.1.2.3.exe', 'InfinityKeys.Setup.1.2.3.exe.blockmap',
    'InfinityKeys-1.2.3-win.zip', 'InfinityKeys-1.2.3-arm64-win.zip',
    'InfinityKeys-1.2.3.AppImage', 'InfinityKeys-1.2.3-arm64.AppImage',
    'infinitykeys_1.2.3_amd64.deb', 'infinitykeys_1.2.3_arm64.deb'
  ];
  for (const name of fixtures) fs.writeFileSync(path.join(release, name), `fixture:${name}`);
  const run = () => spawnSync(process.execPath, [scriptFile], {
    cwd: dir, env: { ...process.env, GITHUB_REF_NAME: 'v1.2.3' }, encoding: 'utf8'
  });
  let result = run();
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'release-manifest.json'), 'utf8'));
  assert.equal(manifest.version, '1.2.3');
  assert.equal(manifest.assets.length, fixtures.length);
  assert.deepEqual(new Set(manifest.assets.map(a => a.platform)), new Set(['macOS', 'Windows', 'Linux']));
  assert.equal(manifest.assets.find(a => a.filename === 'InfinityKeys.Setup.1.2.3.exe').arch, 'x64+arm64');
  const digest = name => createHash('sha256').update(fs.readFileSync(path.join(release, name))).digest('hex');
  for (const asset of manifest.assets) {
    assert.equal(asset.size, fs.statSync(path.join(release, asset.filename)).size);
    assert.equal(asset.sha256, digest(asset.filename));
    assert.ok(asset.arch);
  }
  const sums = fs.readFileSync(path.join(release, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
  assert.equal(sums.length, fixtures.length + 1, 'packages plus release-manifest.json are checksummed');
  for (const line of sums) {
    const [hash, name] = line.split(/ {2}/);
    assert.equal(hash, digest(name), name);
  }

  const debs = fixtures.filter(name => name.endsWith('.deb')).map(name => path.join(release, name));
  for (const file of debs) fs.unlinkSync(file);
  result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing or empty required Linux deb installer/);
  for (const file of debs) fs.writeFileSync(file, '');
  result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Missing or empty required Linux deb installer/);
});

test('the package registers the link on macOS, Linux and the Microsoft Store', () => {
  assert.deepEqual(require('../package.json').build.protocols, [{ name: 'InfinityKeys', schemes: ['infinitykeys'] }]);
  const script = fs.readFileSync(new URL('../scripts/make-testing-app.sh', import.meta.url), 'utf8');
  assert.match(script, /CFBundleURLSchemes:0 infinitykeys-testing/, 'the Testing app must not take links meant for the installed app');
  assert.match(script, /INFINITYKEYS_LINK_SCHEME string infinitykeys-testing/); assert.match(script, /INFINITYKEYS_RELAY_HOST string mcp-test\.infinitykeys\.app/);
});

test('a release is built without the shared npm cache, and gets a signed record of where it was built', () => {
  assert.doesNotMatch(releaseWorkflow, /^\s*cache: /m);
  assert.equal(releaseWorkflow.match(/package-manager-cache: false/g)?.length, releaseWorkflow.match(/actions\/setup-node@/g).length, 'setup-node also caches by itself');
  const publish = releaseJob('publish');
  assert.match(publish, /uses: actions\/attest-build-provenance@[0-9a-f]{40} # v\d/); assert.match(publish, /subject-path: release\/\*/);
  for (const p of ['contents', 'id-token', 'attestations']) assert.match(publish, new RegExp(`^      ${p}: write$`, 'm'));
  for (const job of ['build', 'store']) assert.doesNotMatch(releaseJob(job), /: write/, job);
  assert.ok(publish.indexOf('SHA256SUMS') < publish.indexOf('attest-build-provenance') && publish.indexOf('attest-build-provenance') < publish.indexOf('action-gh-release'), 'after the files are checked, before they are uploaded');
});
