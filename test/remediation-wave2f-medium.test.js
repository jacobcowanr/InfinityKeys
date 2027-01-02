// Synthetic regression tests for Wave 2F confirmed Mediums. No live traffic, real vault, or external data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { wrapCommand } from '../src/agent-workspace/sandbox.js';
import { encryptBackup, restoreBackup } from '../src/core/backup.js';
import { refuseInGitRepo, gitWorkTreeOf } from '../src/core/exporter.js';
import { parseDelimited, extractDocument } from '../src/core/extract.js';

const tmp = (prefix = 'ik-wave2f-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const clean = (dir) => fs.rmSync(dir, { recursive: true, force: true });
const PASS = 'correct horse battery wave2f';
const FAST = { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const EMPTY = { version: 1, keys: [], chain: [], credentials: [], oauthTokens: [], scopedKeys: [], settings: {}, universals: [] };
const validScoped = (over = {}) => ({
  id: 'scoped-1', kind: 'agent', label: 'agent one', hash: 'a'.repeat(64), hint: 'ik-xx…xxxx',
  providers: [], models: [], budgetUsd: 0, budgetPeriod: 'monthly', expiresAt: null,
  revokedAt: null, createdAt: '2027-01-01T00:00:00.000Z', lastUsedAt: null, ...over
});
const backup = (over = {}) => encryptBackup({ ...EMPTY, ...over }, PASS, { kdf: FAST });

test('Linux command sandbox mounts only system runtime read-only, masks home/hidden, and keeps project writable', () => {
  const { cmd, args } = wrapCommand({ command: 'ls', root: '/home/u/p', temp: '/tmp/t', hidden: ['/data/vault'], home: '/home/u', network: false }, { platform: 'linux' });
  assert.equal(cmd, 'bwrap');
  const joined = args.join(' ');
  assert.notEqual(joined.includes('--ro-bind / /'), true, 'host root must not be mounted wholesale');
  for (const dir of ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/lib32', '/etc']) {
    assert.ok(args.some((a, i) => a === '--ro-bind-try' && args[i + 1] === dir && args[i + 2] === dir), `missing read-only system mount ${dir}`);
  }
  for (const part of ['--unshare-all', '--die-with-parent', '--tmpfs /home/u', '--bind /home/u/p /home/u/p', '--bind /tmp/t /tmp/t', '--tmpfs /data/vault']) {
    assert.ok(joined.includes(part), part);
  }
  assert.ok(args.indexOf('--tmpfs') < args.indexOf('/home/u'));
  assert.ok(args.indexOf('--bind') < args.indexOf('/home/u/p'));
  assert.ok(!args.includes('--share-net'));
});

test('backup restore rejects malformed scoped-key records and hashes', () => {
  const noMutate = { mutate() { throw new Error('should not mutate vault'); } };
  const bad = [
    validScoped({ hash: 'not-hex' }),
    validScoped({ hash: 'a'.repeat(63) }),
    validScoped({ hash: 'z'.repeat(64) }),
    validScoped({ hash: 42 }),
    validScoped({ hash: undefined }),
    validScoped({ id: '' }),
    validScoped({ label: 42 }),
    validScoped({ providers: 'groq' }),
    validScoped({ models: [42] }),
    validScoped({ budgetUsd: -1 }),
    validScoped({ budgetPeriod: 'yearly' }),
    validScoped({ expiresAt: 123 }),
    validScoped({ revokedAt: {} }),
    validScoped({ tier: 'enterprise' }),
    validScoped({ agentLaunch: 'yes' })
  ];
  for (const entry of bad) {
    assert.throws(() => restoreBackup(noMutate, backup({ scopedKeys: [entry] }), PASS, { mode: 'merge' }), /malformed scoped-key record/);
    assert.throws(() => restoreBackup(noMutate, backup({ scopedKeys: [entry] }), PASS, { mode: 'replace' }), /malformed scoped-key record/);
  }
});

test('backup merge rejects duplicate scoped-key identities within one import and skips identities already present', () => {
  const noMutate = { mutate() { throw new Error('should not mutate vault'); } };
  assert.throws(() => restoreBackup(noMutate, backup({ scopedKeys: [validScoped(), validScoped({ hash: 'b'.repeat(64) })] }), PASS, { mode: 'merge' }), /duplicate scoped-key identities/);
  assert.throws(() => restoreBackup(noMutate, backup({ scopedKeys: [validScoped(), validScoped({ id: 'scoped-2' })] }), PASS, { mode: 'merge' }), /duplicate scoped-key identities/);

  const current = validScoped({ id: 'existing', hash: 'c'.repeat(64) });
  const state = { keys: [], chain: [], credentials: [], oauthTokens: [], scopedKeys: [current], universals: [], settings: {} };
  const fakeVault = { mutate(fn) { return fn(state); } };
  const incoming = validScoped({ id: 'new', hash: 'd'.repeat(64) });
  const r = restoreBackup(fakeVault, backup({ scopedKeys: [incoming, current] }), PASS, { mode: 'merge' });
  assert.equal(r.scopedKeys, 1);
  assert.deepEqual(state.scopedKeys.map(s => s.id), ['existing', 'new']);
});

test('Git export protection resolves symlinked destinations and missing paths through them', { skip: process.platform === 'win32' }, t => {
  const base = tmp('ik-wave2f-git-');
  t.after(() => clean(base));
  const repo = path.join(base, 'repo'), outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(outside);
  const dirLink = path.join(outside, 'to-repo');
  fs.symlinkSync(repo, dirLink);
  assert.throws(() => refuseInGitRepo(path.join(dirLink, 'secret.env')), /Git work tree/);
  assert.throws(() => refuseInGitRepo(path.join(dirLink, 'missing', 'secret.env')), /Git work tree/);
  const target = path.join(repo, 'target.env');
  fs.writeFileSync(target, 'old');
  const fileLink = path.join(outside, 'file-link.env');
  fs.symlinkSync(target, fileLink);
  assert.throws(() => refuseInGitRepo(fileLink), /Git work tree/);
  assert.doesNotThrow(() => refuseInGitRepo(path.join(outside, 'safe.env')));
  assert.equal(gitWorkTreeOf(repo), fs.realpathSync(repo));
});

test('delimited parsing bounds rows and cells before building rows/TSV', () => {
  assert.deepEqual(parseDelimited('a,b\nc,d'), [['a', 'b'], ['c', 'd']]);
  assert.throws(() => parseDelimited(','.repeat(1_000_000 + 1)), /too many cells/);
  assert.throws(() => parseDelimited('\n'.repeat(100_000 + 1)), /too many rows/);
});

async function makeZip(entries) {
  const zip = new JSZip();
  for (const [name, value] of entries) zip.file(name, value, { compression: 'DEFLATE' });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function forgeDeclaredSize(zipBuf, declared) {
  const b = Buffer.from(zipBuf);
  const eocd = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0);
  const central = b.readUInt32LE(eocd + 16);
  assert.equal(b.readUInt32LE(0), 0x04034b50);
  b.writeUInt32LE(declared, 22);
  assert.equal(b.readUInt32LE(central), 0x02014b50);
  b.writeUInt32LE(declared, central + 24);
  return b;
}

test('ZIP decompression aborts while streaming when actual output exceeds the budget despite declared size', async () => {
  const bomb = await makeZip([['bomb.txt', Buffer.alloc(26 * 1024 * 1024, 65)]]);
  const forged = forgeDeclaredSize(bomb, 1024);
  await assert.rejects(extractDocument(forged, 'forged.zip'), /25 MB decompressed limit/);
  // Normal archives still extract.
  const normal = await makeZip([['safe.txt', 'fixture text']]);
  const out = await extractDocument(normal, 'safe.zip');
  assert.match(out.text, /fixture text/);
});

test('spreadsheet shared-string expansion is rejected before unbounded row construction', async () => {
  const shared = 'x'.repeat(1024 * 1024);
  const columns = Array.from({ length: 8 }, (_, i) => `<c r="${String.fromCharCode(65 + i)}1" t="s"><v>0</v></c>`).join('');
  const xlsx = await makeZip([
    ['xl/workbook.xml', '<workbook><sheets><sheet name="Sheet1"/></sheets></workbook>'],
    ['xl/sharedStrings.xml', `<sst><si><t>${shared}</t></si></sst>`],
    ['xl/worksheets/sheet1.xml', `<worksheet><sheetData><row r="1">${columns}</row></sheetData></worksheet>`]
  ]);
  await assert.rejects(extractDocument(xlsx, 'shared-bomb.xlsx'), /Spreadsheet text exceeds the 5 MB limit/);
});
