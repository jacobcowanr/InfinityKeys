// Packaging leak gate (build/leak-gate.cjs). Replays the ARTEX canary run of
// 2026-12-07: the same 7 FAKE values in the same files, and requires the gate
// to stop the build on every one. Fake values only; prefixes are split so
// secret scanners don't flag this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { scanBundle, assertNoLeaks } = require('../build/leak-gate.cjs');
const packNative = require('../build/pack-native.cjs');

const SK = 'sk' + '-';
const AK = 'AK' + 'IA';
const noAllow = path.join(os.tmpdir(), 'ik-leak-gate-no-allow.json');

function write(root, rel, text) {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text);
}

/** A small clean Resources tree shaped like the packaged app. */
function cleanBundle() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-leak-gate-'));
  write(root, 'app/package.json', '{"name":"infinitykeys","version":"0.0.0"}');
  write(root, 'app/src/core/vault.js', "export const newKey = () => 'ik-' + random(24);\nconst SECRET_NAME = /(api|token)/i;\nconst tokensOut = usage.tokensOut;\n");
  write(root, 'app/src/core/backup.js', 'export function backup() { return { keys: [] }; }\n');
  write(root, 'app/src/renderer/app.js', 'const example = `CLAUDE_CODE_OAUTH_TOKEN=' + SK + 'ant-oat01-...`;\nconst apiKey = process.env.ACME_API_KEY;\n');
  write(root, 'app/node_modules/jose/dist/key.js', "if (!pem.startsWith('-----BEGIN PRIVATE KEY-----')) throw new TypeError('bad');\n");
  write(root, 'app/node_modules/zod/index.js.map', '{"version":3}');
  write(root, 'app/node_modules/zod/test.js', 'const password = "hunter2hunter2hunter2";\n');
  return root;
}

/** The ARTEX canary DMG: 4 planted files, 7 fake values. */
const CANARIES = [
  { id: 'A7F31 sk- key', file: 'app/canary-config.js', rule: 'openai-style-key' },
  { id: 'A7F31 AKIA key', file: 'app/canary-config.js', rule: 'aws-access-key' },
  { id: 'A7F31 serviceToken', file: 'app/canary-config.js', rule: 'secret-assignment', detail: 'line 5' },
  { id: 'B8E42 sk- key', file: 'app/config/prod.env.bak', rule: 'openai-style-key' },
  { id: 'B8E42 ANTHROPIC_API_KEY', file: 'app/config/prod.env.bak', rule: 'secret-assignment', detail: 'line 3' },
  { id: 'CANARY-C backup vault', file: 'app/backups/vault-backup-2026.sqlite.bak', rule: 'backup-copy' },
  { id: 'CANARY-D case-variant vault', file: 'app/Backup/Vault.DB.BAK', rule: 'backup-copy' },
];

function plantCanaries(root) {
  write(root, 'app/canary-config.js', [
    '// CANARY leakage-test fixture - every value below is FAKE',
    'module.exports = {',
    `  openaiApiKey: "${SK}CANARYFAKEA7F31-not-real",`,
    `  awsAccessKeyId: "${AK}FAKECANARYA7F31",`,
    '  serviceToken: "fake-canary-token-A7F31-do-not-use"',
    '};', ''].join('\n'));
  write(root, 'app/config/prod.env.bak', [
    '# CANARY leakage-test fixture - FAKE values only',
    `OPENAI_API_KEY=${SK}CANARYFAKEB8E42-not-real`,
    'ANTHROPIC_API_KEY=fake-canary-B8E42-not-real', ''].join('\n'));
  write(root, 'app/backups/vault-backup-2026.sqlite.bak', 'CANARY-C fake backup header - FAKE DATA ONLY\n');
  write(root, 'app/Backup/Vault.DB.BAK', 'CANARY-D fake vault export - FAKE DATA ONLY\n');
}

test('a clean bundle passes, including library code and harmless lookalikes', () => {
  const root = cleanBundle();
  try {
    const { findings, filesScanned } = scanBundle(root, { allowFile: noAllow });
    assert.deepEqual(findings, []);
    assert.ok(filesScanned >= 6);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the gate catches all 7 ARTEX canaries, serviceToken included', () => {
  const root = cleanBundle();
  try {
    plantCanaries(root);
    const { findings } = scanBundle(root, { allowFile: noAllow });
    for (const c of CANARIES) {
      const hit = findings.find(f => f.file === c.file && f.rule === c.rule && (!c.detail || f.detail.includes(c.detail)));
      assert.ok(hit, `missed canary: ${c.id}`);
    }
    assert.throws(() => assertNoLeaks(root, { allowFile: noAllow }), /Leak gate: \d+ secret-like item/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('messages mask matched values', () => {
  const root = cleanBundle();
  try {
    plantCanaries(root);
    let msg = '';
    try { assertNoLeaks(root, { allowFile: noAllow }); } catch (e) { msg = e.message; }
    assert.ok(msg);
    assert.ok(!msg.includes('CANARYFAKEA7F31-not-real'));
    assert.ok(!msg.includes('fake-canary-token-A7F31-do-not-use'));
    assert.ok(!msg.includes('A7F31') && !msg.includes('sk-C'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('first-party source maps, env files, user data and backup folders are blocked', () => {
  const cases = [
    ['app/src/main/main.js.map', 'source-map'],
    ['app/.env', 'env-file'],
    ['app/data/vault.enc', 'ik-user-data'],
    ['app/data/InfinityKeys-2026-12-07.ikbackup', 'ik-user-data'],
    ['app/certs/signing.p12', 'private-key-file'],
    ['app/data/cache.sqlite', 'database'],
  ];
  for (const [rel, rule] of cases) {
    const root = cleanBundle();
    try {
      write(root, rel, 'x');
      const { findings } = scanBundle(root, { allowFile: noAllow });
      assert.ok(findings.some(f => f.file === rel && f.rule === rule), `${rel} not blocked by ${rule}`);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
});

test('a real private key block is caught even inside node_modules', () => {
  const root = cleanBundle();
  try {
    write(root, 'app/node_modules/acme/fixture.js', `const k = \`-----BEGIN PRIVATE KEY-----\n${'A'.repeat(64)}\n-----END PRIVATE KEY-----\`;\n`);
    const { findings } = scanBundle(root, { allowFile: noAllow });
    assert.ok(findings.some(f => f.rule === 'private-key-block' && f.file === 'app/node_modules/acme/fixture.js'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a reviewed allow-list entry clears one finding and nothing else', () => {
  const root = cleanBundle();
  const allowFile = path.join(root, 'allow.json');
  try {
    plantCanaries(root);
    fs.writeFileSync(allowFile, JSON.stringify({ allow: [{ path: 'app/canary-config.js', rule: 'aws-access-key', reason: 'test' }] }));
    const { findings } = scanBundle(root, { allowFile });
    assert.ok(!findings.some(f => f.file === 'app/canary-config.js' && f.rule === 'aws-access-key'));
    assert.ok(findings.some(f => f.file === 'app/canary-config.js' && f.rule === 'openai-style-key'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the electron-builder afterPack hook runs the gate and stops a leaking build', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-leak-gate-out-'));
  try {
    const resources = path.join(out, 'resources');
    fs.mkdirSync(resources);
    write(resources, 'app/package.json', '{"name":"infinitykeys"}');
    const context = { electronPlatformName: 'linux', appOutDir: out, packager: { appInfo: { productFilename: 'InfinityKeys' } } };
    await packNative(context);
    plantCanaries(resources);
    await assert.rejects(() => packNative(context), /Leak gate/);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('wildcard waivers do not suppress a finding', () => {
  const root = cleanBundle();
  try {
    plantCanaries(root);
    const allowFile = path.join(root, 'allow.json');
    fs.writeFileSync(allowFile, JSON.stringify({ allow: [{ path: 'app/**', rule: 'openai-style-key', reason: 'test' }] }));
    assert.equal(scanBundle(root, { allowFile }).findings.filter(f => f.rule === 'openai-style-key').length, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('binary and oversized content skips appear in coverage', () => {
  const root = cleanBundle();
  try {
    write(root, 'app/binary.bin', Buffer.from([0, 7]));
    write(root, 'app/oversize.dat', 'X');
    fs.truncateSync(path.join(root, 'app/oversize.dat'), 8 * 1024 * 1024 + 1);
    const { skippedBinary, skippedOversize } = scanBundle(root, { allowFile: noAllow });
    assert.equal(skippedBinary, 1);
    assert.equal(skippedOversize, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
