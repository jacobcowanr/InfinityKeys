#!/usr/bin/env node
// Builds test/fixtures/* for the document-import tests. All keys are FAKE.
// Word/RTF/ODT/.doc come from macOS `textutil` (real converters); Excel/PowerPoint are built with jszip.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../test/fixtures');
fs.mkdirSync(dir, { recursive: true });
const out = f => path.join(dir, f);

// Keys used across fixtures
export const K = {
  groq: 'gsk_FixtureGroqKey7Hq2Lm9Px4Vb8Nd3',
  gemini: 'AIzaSyFixtureGeminiKey12345678901234',
  mistral: 'Fx7mistralFixtureKey9q2w3e4r5t6y',
  openrouter: 'sk-or-v1-fixtureopenrouterkey42abc',
  cohere: 'CoHeReFixtureTableKey0000000000001',
  deepseek: 'DeepSeekFixtureSheetKey00000000002',
  password: 'Hunter2SitePasswordNotAKey!!1234'
};

const docHtml = `<!doctype html><html><body>
<h1>Team API keys (FAKE)</h1>
<p>GROQ_API_KEY=${K.groq}</p>
<p>Mistral API key: ${K.mistral}</p>
<table border="1"><tr><th>Provider</th><th>API Key</th><th>Password</th></tr>
<tr><td>Cohere</td><td>${K.cohere}</td><td>${K.password}</td></tr></table>
</body></html>`;
fs.writeFileSync(out('doc.html'), docHtml);
if (process.platform === 'darwin') {
  for (const fmt of ['docx', 'rtf', 'odt', 'doc']) {
    execFileSync('textutil', ['-convert', fmt, out('doc.html'), '-output', out(`keys.${fmt}`)]);
  }
}

// Excel: a sheet with a header row; the Password column must be ignored.
const xlsx = new JSZip();
const shared = ['Provider', 'API Key', 'Password', 'DeepSeek', K.deepseek, K.password, 'Gemini', K.gemini];
xlsx.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
xlsx.file('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="Keys" sheetId="1"/></sheets></workbook>');
xlsx.file('xl/sharedStrings.xml', `<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map(s => `<si><t>${s}</t></si>`).join('')}</sst>`);
const c = (ref, i) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
xlsx.file('xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
<row r="1">${c('A1', 0)}${c('B1', 1)}${c('C1', 2)}</row>
<row r="2">${c('A2', 3)}${c('B2', 4)}${c('C2', 5)}</row>
<row r="3">${c('A3', 6)}${c('B3', 7)}</row></sheetData></worksheet>`);
fs.writeFileSync(out('keys.xlsx'), await xlsx.generateAsync({ type: 'nodebuffer' }));

// Word with a real table (textutil flattens tables, so build this one by hand).
const docx = new JSZip();
const wc = t => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`;
docx.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:r><w:t>Vendor credentials</w:t></w:r></w:p>
<w:tbl><w:tr>${wc('Provider')}${wc('API Key')}${wc('Password')}</w:tr><w:tr>${wc('Cohere')}${wc(K.cohere)}${wc(K.password)}</w:tr></w:tbl>
</w:body></w:document>`);
fs.writeFileSync(out('table.docx'), await docx.generateAsync({ type: 'nodebuffer' }));

// PowerPoint: one slide with a key.
const pptx = new JSZip();
pptx.file('ppt/presentation.xml', '<?xml version="1.0"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>');
pptx.file('ppt/slides/slide1.xml', `<?xml version="1.0"?><p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree><p:sp><p:txBody>
<a:p><a:r><a:t>Demo setup</a:t></a:r></a:p><a:p><a:r><a:t>OpenRouter key: </a:t></a:r><a:r><a:t>${K.openrouter}</a:t></a:r></a:p>
</p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
fs.writeFileSync(out('keys.pptx'), await pptx.generateAsync({ type: 'nodebuffer' }));

// CSV with quoted cells and a header.
fs.writeFileSync(out('keys.csv'), `"Provider","API Key","Notes"\n"Mistral","${K.mistral}","main, personal"\n"Groq","${K.groq}",""\n`);

// A plain zip holding an .env and a note.
const zip = new JSZip();
zip.file('project/.env', `GEMINI_API_KEY=${K.gemini}\n`);
zip.file('project/notes.txt', `cohere token: ${K.cohere}\n`);
zip.file('__MACOSX/._junk', 'x');
fs.writeFileSync(out('bundle.zip'), await zip.generateAsync({ type: 'nodebuffer' }));

console.log('fixtures written to', dir);
