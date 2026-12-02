// Document import: every format in test/fixtures (built by scripts/make-fixtures.js; all keys FAKE).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';

const fx = f => path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', f);
const K = {
  groq: 'gsk_FixtureGroqKey7Hq2Lm9Px4Vb8Nd3', gemini: 'AIzaSyFixtureGeminiKey12345678901234',
  mistral: 'Fx7mistralFixtureKey9q2w3e4r5t6y', openrouter: 'sk-or-v1-fixtureopenrouterkey42abc',
  cohere: 'CoHeReFixtureTableKey0000000000001', deepseek: 'DeepSeekFixtureSheetKey00000000002',
  password: 'Hunter2SitePasswordNotAKey!!1234'
};
const mac = process.platform === 'darwin';
let scanUploads, Vault, extract, vault;

before(async () => {
  tempHome();
  ({ scanUploads } = await import('../src/core/importer.js'));
  ({ Vault } = await import('../src/core/vault.js'));
  extract = await import('../src/core/extract.js');
  vault = new Vault().init();
});

async function scan(file) {
  const r = await scanUploads([{ name: file, bytes: fs.readFileSync(fx(file)) }], vault);
  assert.ok(!JSON.stringify(r).includes(K.password), `${file}: a password-column value must never be imported`);
  return r;
}
const values = r => Object.fromEntries(r.filter(c => !c.skipped).map(c => [c.provider, c.value]));

test('sniff identifies formats by content, not extension', () => {
  const s = (f, n) => extract.sniff(fs.readFileSync(fx(f)), n ?? f);
  assert.equal(s('text.pdf'), 'pdf');
  assert.equal(s('screenshot.png', 'renamed.txt'), 'image');
  assert.equal(s('keys.docx'), 'zip');
  assert.equal(s('keys.doc'), 'ole');
  assert.equal(s('keys.rtf'), 'rtf');
  assert.equal(s('keys.csv'), 'csv');
});

test('text PDF', async () => {
  const v = values(await scan('text.pdf'));
  assert.deepEqual(v, { groq: K.groq, google: K.gemini, mistral: K.mistral, openrouter: K.openrouter });
});

test('Word (.docx) paragraphs and real tables', async () => {
  assert.deepEqual(values(await scan('keys.docx')), { groq: K.groq, mistral: K.mistral });
  const t = (await scan('table.docx')).find(c => c.provider === 'cohere');
  assert.equal(t.value, K.cohere);
  assert.match(t.name, /Cohere/);
});

test('Excel (.xlsx) uses the "API Key" column and ignores Password', async () => {
  const r = await scan('keys.xlsx');
  assert.deepEqual(values(r), { deepseek: K.deepseek, google: K.gemini });
  assert.equal(r.find(c => c.provider === 'deepseek').source.kind, 'Excel');
});

test('PowerPoint, OpenDocument, RTF, CSV and zip', async () => {
  assert.deepEqual(values(await scan('keys.pptx')), { openrouter: K.openrouter });
  assert.deepEqual(values(await scan('keys.odt')), { groq: K.groq, mistral: K.mistral, cohere: K.cohere });
  assert.deepEqual(values(await scan('keys.rtf')), { groq: K.groq, mistral: K.mistral });
  assert.deepEqual(values(await scan('keys.csv')), { mistral: K.mistral, groq: K.groq });
  assert.deepEqual(values(await scan('bundle.zip')), { google: K.gemini, cohere: K.cohere });
});

test('legacy Office and unknown binaries are skipped with a helpful reason', async () => {
  const [doc] = await scan('keys.doc');
  assert.equal(doc.skipped, true);
  assert.match(doc.reason, /Re-save it as \.docx/);
  const [bin] = await scanUploads([{ name: 'x.bin', bytes: Buffer.from([1, 0, 2, 0, 3]) }], vault);
  assert.match(bin.reason, /Unsupported/);
  const [big] = await scanUploads([{ name: 'big.pdf', bytes: Buffer.alloc(26 * 1024 * 1024) }], vault);
  assert.match(big.reason, /25 MB/);
});

test('screenshot (Apple Vision OCR) finds every key and flags it as OCR', { skip: !mac && 'needs macOS' }, async () => {
  const r = await scan('screenshot.png');
  assert.deepEqual(values(r), { groq: K.groq, google: K.gemini, mistral: K.mistral, openrouter: K.openrouter });
  assert.ok(r.every(c => c.warnings.some(w => /OCR/.test(w))));
  assert.equal(r[0].source.kind, 'Image (OCR)');
});

test('scanned PDF (no text layer) falls back to OCR', { skip: !mac && 'needs macOS' }, async () => {
  const r = await scan('scanned.pdf');
  assert.deepEqual(values(r), { groq: K.groq, google: K.gemini, mistral: K.mistral, openrouter: K.openrouter });
  assert.equal(r[0].source.kind, 'Scanned PDF (OCR)');
});

test('observationsToText orders OCR fragments into lines', () => {
  const t = extract.observationsToText([
    { page: 1, text: 'sk-or-v1-abc', x: 0.5, y: 0.50, h: 0.05 },
    { page: 1, text: 'Title', x: 0.1, y: 0.80, h: 0.05 },
    { page: 1, text: 'OpenRouter:', x: 0.1, y: 0.51, h: 0.05 }
  ]);
  assert.equal(t, 'Title\nOpenRouter: sk-or-v1-abc');
});

test('OCR look-alike Cyrillic is mapped back to Latin inside keys only (macOS 26 Vision)', async () => {
  // Exact misreads from the macos-26-arm64 CI runner.
  const t = extract.observationsToText([
    { page: 1, text: 'GROQ_API_KEY=gsk_FixtureGroqKey7Hq2Lm9Рх4Vb8Nd3', x: 0.1, y: 0.8, h: 0.05 },
    { page: 1, text: 'Mistral API key: Fx7mistralFixtureKey9q2w3e4r5tбу', x: 0.1, y: 0.6, h: 0.05 },
    { page: 1, text: 'Ключ API', x: 0.1, y: 0.4, h: 0.05 }
  ]);
  assert.equal(t, `GROQ_API_KEY=${K.groq}\nMistral API key: ${K.mistral}\nКлюч API`);
  const r = await scanUploads([{ name: 'ocr.txt', bytes: Buffer.from(t) }], vault);
  assert.deepEqual(values(r), { groq: K.groq, mistral: K.mistral });
});
