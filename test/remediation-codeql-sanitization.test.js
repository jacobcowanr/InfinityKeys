// Synthetic offline regressions for the four approved CodeQL sanitization alerts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { tempHome, assertMode } from './helpers.js';
import { decodeXml, stripXmlTags, officeXmlToText, extractDocument } from '../src/core/extract.js';
import { cell, buildRegister } from '../src/core/register.js';
import { Vault } from '../src/core/vault.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function withTempHome(fn) {
  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  const home = tempHome();
  try { return await fn(home); }
  finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

async function makeZip(entries) {
  const zip = new JSZip();
  for (const [name, value] of entries) zip.file(name, value, { compression: 'DEFLATE' });
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

function rowCells(line) {
  const cells = []; let cur = '', slash = false;
  for (const ch of line.trim()) {
    if (slash) { cur += ch; slash = false; }
    else if (ch === '\\') { cur += ch; slash = true; }
    else if (ch === '|') { cells.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells.slice(1, -1);
}

test('XML decoding and scanner: entities, comments, PIs, CDATA, quote-aware tags and unclosed tails', () => {
  assert.equal(decodeXml('A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;'), `A & B < C > D "E" 'F'`);
  assert.equal(decodeXml('A&#x110000;B &#1114112; &#x10FFFF;'), `A&#x110000;B &#1114112; ${String.fromCodePoint(0x10ffff)}`);
  assert.equal(decodeXml('&#x; &#; &bogus; &#65;'), '&#x; &#; &bogus; A');

  assert.equal(stripXmlTags('a<!-- hidden -->b'), 'ab');
  assert.equal(stripXmlTags('a<!-- unclosed'), 'a');
  assert.equal(stripXmlTags('a<?pi x?>b'), 'ab');
  assert.equal(stripXmlTags('a<?pi unclosed'), 'a');
  assert.equal(stripXmlTags('a<![CDATA[gsk_syntheticCdata000000]]>b'), 'agsk_syntheticCdata000000b');
  assert.equal(stripXmlTags('a<![CDATA[<not-a-tag>]]>b'), 'a<not-a-tag>b');
  assert.equal(stripXmlTags('<scr<script>ipt>ok</script>'), 'ipt>ok');
  assert.equal(stripXmlTags('<<a/>b>'), 'b>');
  assert.equal(stripXmlTags('hi<broken'), 'hi');
  assert.equal(stripXmlTags('<w:t attr="a>b">hello</w:t>'), 'hello');
});

test('officeXmlToText handles Word, ODF and PowerPoint text, tables, tabs, breaks and entities once', () => {
  assert.equal(officeXmlToText('<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p><w:p><w:r><w:t>World</w:t></w:r></w:p></w:body></w:document>'), 'Hello\nWorld\n');
  assert.equal(officeXmlToText('<office:document-content><text:p>First</text:p><text:h>Heading</text:h><text:p>Second</text:p></office:document-content>'), 'First\nHeading\nSecond\n');
  assert.equal(officeXmlToText('<p:sld><a:p><a:r><a:t>Slide</a:t></a:r></a:p></p:sld>'), 'Slide\n');

  const table = '<w:tr><w:tc><w:p><w:r><w:t>API Key</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>gsk_fakeTableCell0000000000000</w:t></w:r></w:p></w:tc></w:tr>';
  assert.equal(officeXmlToText(table), 'API Key\tgsk_fakeTableCell0000000000000\n');
  const multi = '<w:tr><w:tc><w:p><w:r><w:t>Part one</w:t></w:r></w:p><w:p><w:r><w:t>Part two</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Value</w:t></w:r></w:p></w:tc></w:tr>';
  assert.equal(officeXmlToText(multi), 'Part one Part two\tValue\n');
  assert.equal(officeXmlToText('<w:p><w:r><w:t>A</w:t><w:tab/><w:t>B</w:t><w:br/><w:t>C</w:t></w:r></w:p>'), 'A\tB\nC\n');
  assert.equal(officeXmlToText('<text:p>A<text:tab/>B<text:line-break/>C</text:p>'), 'A\tB\nC\n');
  assert.equal(officeXmlToText('<a:p>A<a:br/>B</a:p>'), 'A\nB\n');

  assert.equal(officeXmlToText('<w:p><w:r><w:t>A &amp; B &lt; C &gt; D</w:t></w:r></w:p>'), 'A & B < C > D\n');
  assert.equal(officeXmlToText('<w:p><w:r><w:t>&amp;lt;</w:t></w:r></w:p>'), '&lt;\n', 'entities decode once');
  assert.equal(officeXmlToText('<w:p><w:r><w:t>A&#x110000;B</w:t></w:r></w:p>'), 'A&#x110000;B\n');
  assert.equal(officeXmlToText('<w:p><w:r><w:t attr="a>b">hello</w:t></w:r></w:p>'), 'hello\n');
  assert.equal(officeXmlToText('<w:p><w:r><w:t>Hello<!-- hidden --> world<?pi x?></w:t></w:r></w:p>'), 'Hello world\n');
  assert.equal(officeXmlToText('<w:tc><w:p><w:r><w:t><![CDATA[gsk_syntheticCdata000000]]></w:t></w:r></w:p></w:tc>'), 'gsk_syntheticCdata000000\t');
  assert.equal(officeXmlToText('<w:tc><w:p><w:r><w:t>Unclosed cell</w:t></w:r></w:p>'), 'Unclosed cell\t', 'unclosed cell is flushed safely');
});

test('xlsx shared strings use the XML scanner and strip nested tags/comments without double decoding', async () => {
  const wb = '<workbook><sheets><sheet name="Sheet1"/></sheets></workbook>';
  const ss = '<sst>'
    + '<si><t>Header</t></si>'
    + '<si><r><t>gsk_</t></r><r><t>syntheticXlsx000000</t></r></si>'
    + '<si><r><t>a<!-- hidden --><b>B</b>c</t></r></si>'
    + '<si><t>&amp;lt;</t></si>'
    + '</sst>';
  const sheet = '<worksheet><sheetData><row r="1">'
    + '<c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c>'
    + '<c r="E1" t="inlineStr"><is><t>Inline<!-- x --><b>!</b></t></is></c>'
    + '</row></sheetData></worksheet>';
  const xlsx = await makeZip([
    ['xl/workbook.xml', wb],
    ['xl/sharedStrings.xml', ss],
    ['xl/worksheets/sheet1.xml', sheet]
  ]);
  const doc = await extractDocument(xlsx, 'synthetic.xlsx');
  assert.equal(doc.kind, 'xlsx');
  assert.equal(doc.text, '## Sheet: Sheet1\nHeader\tgsk_syntheticXlsx000000\taBc\t&lt;\tInline!');
  assert.ok(!doc.text.includes('hidden'));
  assert.ok(!doc.text.includes('<b>'));

  const extractSrc = fs.readFileSync(path.join(root, 'src/core/extract.js'), 'utf8');
  assert.ok(!extractSrc.includes('/<[^>]+>/g'), 'no naive angle-bracket tag stripping regex remains');
});

test('register cell escapes backslashes before pipes, escapes angle brackets and strips controls/whitespace', () => {
  assert.equal(cell('a\\|b'), `a${'\\'.repeat(3)}|b`);
  assert.equal(cell('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(cell('<script>alert(1)</script><!--'), '&lt;script&gt;alert(1)&lt;/script&gt;&lt;!--');
  assert.equal(cell('a\u0000b\tc\nd\r\ne\u007ff\u009fg'), 'a b c d e f g');
  assert.equal(cell('  one \t two\nthree  '), 'one two three');
  assert.equal(cell('old | key'), 'old \\| key');
  assert.equal(cell('InfinityKeys → Work'), 'InfinityKeys → Work');
  assert.equal(cell('https://example.com/a?b=1&c=2'), 'https://example.com/a?b=1&c=2');
  assert.equal(cell('(chain #1)'), '(chain #1)');
  assert.equal(cell(null), '');
});

test('buildRegister keeps adversarial metadata escaped, tables intact and secrets out', async () => {
  await withTempHome(async () => {
    const secret = 'gsk_FAKEregisterAdversarialSECRET0001';
    const data = {
      keys: [
        { id: 'k1', regNo: 1, name: 'evil|name\\x<script>alert(1)</script><!--', provider: 'groq', purpose: 'p|u\\rpose<script>x</script>\u0000\u009f', environment: 'work\nenv',
          notes: 'note<!--x-->|\\<img src=x>\nsecond line', status: { state: 'valid', checkedAt: '2026-01-05T00:00:00Z' }, lifecycle: 'active', createdAt: '2026-01-01T00:00:00Z', secret },
        { id: 'k2', regNo: 2, name: 'Benign key', provider: 'openai', purpose: 'demo', environment: 'personal', notes: 'plain notes',
          status: { state: 'unchecked' }, lifecycle: 'active', createdAt: '2026-01-02T00:00:00Z', secret: 'gsk_FAKEregisterOtherSECRET000002' }
      ],
      chain: [], scopedKeys: [], universals: [], settings: {},
      credentials: [{ provider: 'aws-s3', name: 'cred|\\<script>x</script>', notes: 'cred|note\u0000<!--', createdAt: '2026-01-03T00:00:00Z', fields: { secretAccessKey: 'FAKEcredSECRETshouldnotappear' } }],
      oauthTokens: [{ provider: 'github', name: 'tok|\\<script>x</script>', notes: 'tok|note\nmore', createdAt: '2026-01-04T00:00:00Z', fields: { scopes: 'read|write<script>', expiresAt: null, accessToken: 'FAKEoauthSECRETshouldnotappear' } }]
    };
    const md = buildRegister(data, { profileName: 'Work|<script>\\', appVersion: '1.0', now: Date.parse('2026-01-05T00:00:00Z') });
    assert.ok(!/<script/i.test(md), 'no raw script tag');
    assert.ok(!md.includes('<!--'), 'no raw HTML comment');
    for (const secretValue of [secret, 'gsk_FAKEregisterOtherSECRET000002', 'FAKEcredSECRETshouldnotappear', 'FAKEoauthSECRETshouldnotappear']) {
      assert.ok(!md.includes(secretValue), 'no secret values');
    }
    const groups = []; let current = null;
    for (const line of md.split('\n')) {
      if (line.startsWith('|')) { if (!current) { current = []; groups.push(current); } current.push(line); }
      else current = null;
    }
    assert.ok(groups.length >= 4, 'summary and metadata tables are present');
    for (const group of groups) {
      const counts = group.map(row => rowCells(row).length);
      assert.ok(counts.every(n => n === counts[0]), `consistent table columns: ${counts.join(',')}`);
    }
    const main = groups.find(g => g[0].includes('| ID | NAME | PROVIDER |'));
    assert.ok(main);
    assert.equal(rowCells(main[0]).length, 15);
    assert.ok(md.includes('&lt;script&gt;'));
    assert.ok(md.includes('\\|'));
    assert.match(md, /Benign key/);
  });
});

test('CLI register writes an escaped 0600 metadata-only file for a synthetic vault', async () => {
  await withTempHome(async home => {
    const v = new Vault().init();
    const secret = 'gsk_FAKEcliAdversarialSECRET0001';
    v.addKey({ name: 'evil|key\\<script>alert(1)</script><!--', provider: 'groq', secret, purpose: 'p|u\\<b>x</b>\u0000\u009f', environment: 'work', notes: 'note|\\<script>x</script>\nsecond line' });
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-reg-adversarial-'));
    try {
      const outFile = path.join(outDir, 'register.md');
      execFileSync(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), 'register', outFile],
        { env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' } });
      const md = fs.readFileSync(outFile, 'utf8');
      assertMode(outFile, 0o600);
      assert.ok(!md.includes(secret));
      assert.ok(!/<script/i.test(md));
      assert.ok(!md.includes('<!--'));
      assert.ok(md.includes('&lt;script&gt;'));
      assert.ok(md.includes('\\|'));
      const table = md.split('\n').filter(l => l.startsWith('|'));
      for (const line of table.filter(l => l.includes('evil'))) assert.equal(rowCells(line).length, 15);
    } finally { fs.rmSync(outDir, { recursive: true, force: true }); }
  });
});
