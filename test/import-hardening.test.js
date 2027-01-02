// Backup/export/zip extraction hardening. Synthetic data and fake secrets only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import JSZip from 'jszip';
import { tempHome } from './helpers.js';
import { encryptBackup, decryptBackup, restoreBackup } from '../src/core/backup.js';
import { buildExport, encryptExport, readExport, importExport } from '../src/core/exporter.js';
import { extractDocument, officeXmlToText } from '../src/core/extract.js';
import { Vault } from '../src/core/vault.js';

const PASS = 'correct horse battery';
const FAST = { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const vaultData = () => ({ version: 1, keys: [], chain: [], credentials: [], oauthTokens: [], scopedKeys: [], settings: {} });
const backupFile = () => JSON.parse(encryptBackup(vaultData(), PASS, { kdf: FAST }));
const exportFile = () => JSON.parse(encryptExport(buildExport(vaultData()), PASS, { kdf: FAST }));
function freshVault(t) {
  const home = tempHome();
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return new Vault().init();
}

test('backup rejects downgraded, malformed and oversized KDF settings cleanly', () => {
  const base = backupFile();
  const cases = [
    ['name', 'pbkdf2'], ['N', 2 ** 13], ['N', 2 ** 21], ['N', 20000], ['N', '16384'], ['N', 2 ** 14 + 1],
    ['r', 0], ['r', 17], ['r', 1.5], ['p', 0], ['p', 5], ['p', 1.5]
  ];
  for (const [field, value] of cases) {
    const b = structuredClone(base); b.kdf[field] = value;
    assert.throws(() => decryptBackup(JSON.stringify(b), PASS), /Unsupported backup encryption settings/, `${field}=${value}`);
  }
  const memory = structuredClone(base); memory.kdf.N = 2 ** 20; memory.kdf.r = 4;
  assert.throws(() => decryptBackup(JSON.stringify(memory), PASS), /Unsupported backup encryption settings/);
  assert.equal(decryptBackup(JSON.stringify(base), PASS).version, 1);
});

test('backup validates base64, decoded lengths and non-empty ciphertext before crypto', () => {
  const base = backupFile();
  const cases = [
    ['salt', ''], ['salt', Buffer.alloc(15).toString('base64')], ['salt', 'not base64'], ['salt', 42],
    ['iv', Buffer.alloc(16).toString('base64')], ['iv', '!!!!!!!!'],
    ['tag', Buffer.alloc(12).toString('base64')], ['tag', ''],
    ['data', ''], ['data', 'not base64'], ['data', 'AB==']
  ];
  for (const [field, value] of cases) {
    const b = structuredClone(base); b[field] = value;
    assert.throws(() => decryptBackup(JSON.stringify(b), PASS), new RegExp(`Invalid backup ${field === 'tag' ? 'authentication tag' : field === 'iv' ? 'IV' : field}`), field);
  }
});

test('backup and restore reject prototype-polluting and structurally unsafe payloads', t => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const data = JSON.parse(`{"version":1,"keys":[],"${key}":{"polluted":true}}`);
    const blob = encryptBackup(data, PASS, { kdf: FAST });
    assert.throws(() => decryptBackup(blob, PASS), /Backup contains unsafe fields/, key);
  }
  const nested = JSON.parse('{"version":1,"keys":[{"id":"fixture","secret":"fake-secret","__proto__":{"polluted":true}}]}');
  assert.throws(() => decryptBackup(encryptBackup(nested, PASS, { kdf: FAST }), PASS), /Backup contains unsafe fields/);
  assert.equal({}.polluted, undefined);

  const malformed = { version: 1, keys: {}, chain: [] };
  const vault = freshVault(t);
  assert.throws(() => restoreBackup(vault, encryptBackup(malformed, PASS, { kdf: FAST }), PASS), /supported vault/);
});

test('export validates KDF settings and every encoded crypto field before crypto', () => {
  const base = exportFile();
  for (const value of [2 ** 13, 20000, '16384']) {
    const b = structuredClone(base); b.kdf.N = value;
    assert.throws(() => readExport(JSON.stringify(b), PASS), /Unsupported export encryption settings/);
  }
  const cases = [
    [b => { b.kdf.salt = ''; }, /Invalid export KDF salt/],
    [b => { b.kdf.salt = Buffer.alloc(15).toString('base64'); }, /Invalid export KDF salt/],
    [b => { b.cipher.iv = Buffer.alloc(16).toString('base64'); }, /Invalid export cipher IV/],
    [b => { b.cipher.iv = 'not base64'; }, /Invalid export cipher IV/],
    [b => { b.cipher.tag = Buffer.alloc(12).toString('base64'); }, /Invalid export cipher authentication tag/],
    [b => { b.data = ''; }, /Invalid export data/],
    [b => { b.data = 'AB=='; }, /Invalid export data/]
  ];
  for (const [mutate, expected] of cases) {
    const b = structuredClone(base); mutate(b);
    assert.throws(() => readExport(JSON.stringify(b), PASS), expected);
  }
  assert.deepEqual(readExport(JSON.stringify(base), PASS).keys, []);
});

test('plain and encrypted exports reject prototype-polluting JSON', () => {
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const plain = JSON.stringify(JSON.parse(`{"format":"infinitykeys-export","version":1,"keys":[],"${key}":{"polluted":true}}`));
    assert.throws(() => readExport(plain), /Export contains unsafe fields/, key);
  }
  const inner = JSON.parse('{"keys":[{"value":"fake-secret","__proto__":{"polluted":true}}],"credentials":[],"oauthTokens":[]}');
  assert.throws(() => readExport(encryptExport(inner, PASS, { kdf: FAST }), PASS), /Export contains unsafe fields/);
  assert.equal({}.polluted, undefined);
});

test('import bounds records, secrets and metadata without truncating credentials', t => {
  const vault = freshVault(t);
  const payload = {
    keys: [
      { value: 'x'.repeat(16 * 1024 + 1) },
      { provider: 'custom', name: 'Bounded', value: 'fake-valid-secret-123', tags: Array.from({ length: 25 }, (_, i) => `tag-${i}`), note: 'n'.repeat(3000) }
    ],
    credentials: [
      { provider: 'aws-s3', fields: { accessKeyId: 'AKIAFAKE0000000001', secretAccessKey: 'x'.repeat(16 * 1024 + 1) } },
      { provider: 'aws-s3', name: 'Valid credential', fields: { accessKeyId: 'AKIAFAKE0000000002', secretAccessKey: 'fake-credential-secret' } }
    ],
    oauthTokens: [
      { provider: 'github', fields: { accessToken: 'x'.repeat(16 * 1024 + 1) } },
      { provider: 'github', name: 'Valid token', fields: { accessToken: 'ghp_fixture_123456789' } }
    ]
  };
  assert.deepEqual(importExport(vault, payload), { added: 1, skipped: 1, credentials: 1, oauthTokens: 1 });
  const key = vault.read().keys[0];
  assert.equal(key.tags.length, 20);
  assert.equal(key.notes.length, 2000);
  assert.throws(() => importExport(vault, { keys: Array.from({ length: 5001 }, () => ({ value: 'x' })) }), /too many entries/);
  const unsafe = JSON.parse('{"keys":[],"__proto__":{"polluted":true}}');
  assert.throws(() => importExport(vault, unsafe), /Export contains unsafe fields/);
});

async function makeZip(entries) {
  const zip = new JSZip();
  for (const [name, value] of entries) zip.file(name, value, { compression: 'DEFLATE' });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

test('zip extraction rejects excessive entry counts and decompressed bytes', async () => {
  const many = await makeZip(Array.from({ length: 201 }, (_, i) => [`key-${i}.txt`, `fixture-${i}`]));
  await assert.rejects(extractDocument(many, 'many.zip'), /more than 200 entries/);
  const bomb = await makeZip([['bomb.txt', Buffer.alloc(26 * 1024 * 1024, 65)]]);
  await assert.rejects(extractDocument(bomb, 'bomb.zip'), /25 MB decompressed limit/);
});

test('office XML and shared-string expansion have hard text caps', async () => {
  assert.throws(() => officeXmlToText('A'.repeat(6 * 1024 * 1024)), /5 MB/);
  const docx = await makeZip([['word/document.xml', `<w:document><w:p>${'A'.repeat(6 * 1024 * 1024)}</w:p></w:document>`]]);
  await assert.rejects(extractDocument(docx, 'bomb.docx'), /Zip text exceeds the 5 MB limit/);

  const shared = 'x'.repeat(100_000);
  const columns = Array.from({ length: 60 }, (_, i) => {
    let n = i + 1, name = '';
    while (n) { name = String.fromCharCode(65 + (n - 1) % 26) + name; n = Math.floor((n - 1) / 26); }
    return `<c r="${name}1" t="s"><v>0</v></c>`;
  }).join('');
  const xlsx = await makeZip([
    ['xl/workbook.xml', '<workbook><sheets><sheet name="Sheet1"/></sheets></workbook>'],
    ['xl/sharedStrings.xml', `<sst><si><t>${shared}</t></si></sst>`],
    ['xl/worksheets/sheet1.xml', `<worksheet><sheetData><row r="1">${columns}</row></sheetData></worksheet>`]
  ]);
  await assert.rejects(extractDocument(xlsx, 'expanded.xlsx'), /Spreadsheet text exceeds the 5 MB limit/);
});

test('backup and export reject prefix-truncated real AES-GCM authentication tags', () => {
  const b = backupFile();
  const realBackupTag = Buffer.from(b.tag, 'base64');
  for (const len of [4, 12, 15]) {
    const truncated = structuredClone(b);
    truncated.tag = realBackupTag.subarray(0, len).toString('base64');
    assert.throws(() => decryptBackup(JSON.stringify(truncated), PASS), /Invalid backup authentication tag/, `backup len=${len}`);
  }
  const e = exportFile();
  const realExportTag = Buffer.from(e.cipher.tag, 'base64');
  for (const len of [4, 12, 15]) {
    const truncated = structuredClone(e);
    truncated.cipher.tag = realExportTag.subarray(0, len).toString('base64');
    assert.throws(() => readExport(JSON.stringify(truncated), PASS), /Invalid export cipher authentication tag/, `export len=${len}`);
  }
});
