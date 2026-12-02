// Turns an uploaded file (any format we can read) into plain text for the key
// scanner. Tables (Excel, CSV, Word/ODF tables) come out as tab-separated rows
// so the scanner can use column headers like "API Key".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

export const MAX_UPLOAD = 25 * 1024 * 1024;
const MAX_TEXT = 5 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 200;
const OCR_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ocr-vision.jxa.js');

export class UnsupportedFile extends Error {}

const KIND_LABEL = { text: 'Text', pdf: 'PDF', 'pdf-ocr': 'Scanned PDF (OCR)', image: 'Image (OCR)', docx: 'Word', xlsx: 'Excel',
  pptx: 'PowerPoint', odf: 'OpenDocument', rtf: 'RTF', zip: 'Zip archive', csv: 'CSV' };
export const kindLabel = k => KIND_LABEL[k] || k;

/** Identify a file by its first bytes (extension only breaks ties). */
export function sniff(buf, name = '') {
  const head = buf.subarray(0, 16).toString('latin1');
  const ext = path.extname(name).toLowerCase();
  if (head.startsWith('%PDF')) return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 3 && buf[3] === 4) return 'zip';
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'ole';
  if (buf[0] === 0x89 && head.slice(1, 4) === 'PNG') return 'image';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image';
  if (head.startsWith('GIF8') || head.startsWith('II*\u0000') || head.startsWith('MM\u0000*')) return 'image';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image';
  if (head.slice(4, 8) === 'ftyp' && /heic|heix|hevc|mif1|msf1|avif/.test(head.slice(8, 12))) return 'image';
  if (head.startsWith('BM') && ext === '.bmp') return 'image';
  if (head.startsWith('{\\rtf')) return 'rtf';
  if (buf[0] === 0xff && buf[1] === 0xfe) return 'utf16le';
  if (buf[0] === 0xfe && buf[1] === 0xff) return 'utf16be';
  if (buf.subarray(0, 8192).includes(0)) return 'binary';
  return /\.(csv|tsv)$/i.test(ext) ? 'csv' : 'text';
}

// ---------- helpers ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeXml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) =>
    e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()]);
}

const cellText = s => s.replace(/[\t\r\n]+/g, ' ').trim();

/** Word/PowerPoint/OpenDocument XML → text. Table rows become tab-separated lines. */
export function officeXmlToText(xml) {
  return decodeXml(xml
    // a table cell (which may hold several paragraphs) collapses to one tab-terminated value
    .replace(/<(w:tc|table:table-cell|a:tc)\b[\s\S]*?<\/\1>/g, m =>
      cellText(decodeXml(m.replace(/<\/(w:p|text:p|a:p)>/g, ' ').replace(/<[^>]+>/g, ''))) + '\t')
    .replace(/<(w:tab|text:tab)\/>/g, '\t')
    .replace(/<(w:br|text:line-break|a:br)\b[^>]*\/>/g, '\n')
    .replace(/<\/(w:p|text:p|text:h|a:p|w:tr|table:table-row|a:tr)>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/\t+\n/g, '\n');
}

/** Minimal RFC-4180 CSV/TSV parser → rows of cells. */
export function parseDelimited(text) {
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0 || text.length);
  const delim = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t'
    : (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const rowsToTsv = rows => rows.map(r => r.map(cellText).join('\t').replace(/\t+$/, '')).join('\n');

function colIndex(ref) {
  const letters = (ref.match(/^[A-Z]+/i) || ['A'])[0].toUpperCase();
  let n = 0; for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

async function xlsxToText(zip) {
  const shared = [];
  const ss = await zip.file('xl/sharedStrings.xml')?.async('string');
  if (ss) for (const si of ss.match(/<si\b[\s\S]*?<\/si>/g) || []) shared.push(decodeXml((si.match(/<t\b[^>]*>[\s\S]*?<\/t>/g) || []).map(t => t.replace(/<[^>]+>/g, '')).join('')));
  const wb = await zip.file('xl/workbook.xml')?.async('string') || '';
  const names = [...wb.matchAll(/<sheet\b[^>]*name="([^"]*)"/g)].map(m => decodeXml(m[1]));
  const sheets = Object.keys(zip.files).filter(f => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))
    .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
  const parts = [];
  for (const [si, f] of sheets.entries()) {
    const xml = await zip.file(f).async('string');
    const rows = [];
    for (const r of xml.match(/<row\b[\s\S]*?<\/row>/g) || []) {
      const cells = [];
      for (const c of r.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) || []) {
        const ref = (c.match(/\br="([A-Z]+)\d+"/i) || [, 'A'])[1];
        const type = (c.match(/\bt="([^"]+)"/) || [])[1];
        let v = '';
        if (type === 'inlineStr') v = decodeXml((c.match(/<t\b[^>]*>([\s\S]*?)<\/t>/) || [, ''])[1]);
        else {
          const raw = (c.match(/<v>([\s\S]*?)<\/v>/) || [, ''])[1];
          v = type === 's' ? (shared[Number(raw)] ?? '') : decodeXml(raw);
        }
        cells[colIndex(ref)] = v;
      }
      rows.push(Array.from(cells, x => x ?? ''));
    }
    parts.push(`## Sheet: ${names[si] || `Sheet${si + 1}`}\n${rowsToTsv(rows)}`);
  }
  return parts.join('\n\n');
}

async function zipToText(buf, name, depth) {
  const zip = await JSZip.loadAsync(buf);
  const has = f => !!zip.file(f);
  if (has('word/document.xml')) {
    const files = Object.keys(zip.files).filter(f => /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(f));
    const xml = await Promise.all(files.map(f => zip.file(f).async('string')));
    return { kind: 'docx', text: xml.map(officeXmlToText).join('\n') };
  }
  if (has('xl/workbook.xml')) return { kind: 'xlsx', text: await xlsxToText(zip) };
  if (has('ppt/presentation.xml')) {
    const slides = Object.keys(zip.files).filter(f => /^ppt\/(slides\/slide|notesSlides\/notesSlide)\d+\.xml$/.test(f))
      .sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]));
    const xml = await Promise.all(slides.map(f => zip.file(f).async('string')));
    return { kind: 'pptx', text: xml.map(officeXmlToText).join('\n') };
  }
  if (has('content.xml') && /opendocument/.test(await zip.file('mimetype')?.async('string') || '')) {
    return { kind: 'odf', text: officeXmlToText(await zip.file('content.xml').async('string')) };
  }
  if (has('Index/Document.iwa') || Object.keys(zip.files).some(f => /^Index\/.*\.iwa$/.test(f))) {
    throw new UnsupportedFile('Apple Pages/Numbers/Keynote files can’t be read directly. Use File → Export To → PDF, Word or Excel, then drop that file.');
  }
  if (depth > 0) throw new UnsupportedFile('Nested zip archives are not scanned');
  // A plain zip: scan every readable file inside it.
  const parts = []; let n = 0;
  for (const [entry, f] of Object.entries(zip.files)) {
    if (f.dir || /(^|\/)(__MACOSX|\.DS_Store)/.test(entry)) continue;
    if (++n > MAX_ZIP_ENTRIES) break;
    try {
      const inner = await extractDocument(Buffer.from(await f.async('uint8array')), entry, { depth: depth + 1 });
      if (inner.text.trim()) parts.push(`## ${entry}\n${inner.text}`);
    } catch { /* skip entries we can't read */ }
  }
  return { kind: 'zip', text: parts.join('\n\n') };
}

async function pdfToText(buf) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let p = 1; p <= Math.min(doc.numPages, 200); p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      pages.push(tc.items.map(i => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join(''));
    }
    return pages.join('\n');
  } finally { await task.destroy?.(); }
}

/** OCR with Apple Vision. Returns text with one line per visual row. */
export function ocr(buf, mode, ext) {
  if (process.platform !== 'darwin') return Promise.reject(new UnsupportedFile('Reading images needs macOS (Apple Vision).'));
  const tmp = path.join(os.tmpdir(), `ik-ocr-${crypto.randomBytes(8).toString('hex')}${ext}`);
  fs.writeFileSync(tmp, buf, { mode: 0o600 });
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-l', 'JavaScript', OCR_SCRIPT, mode, tmp, '20'], { timeout: 120_000, maxBuffer: 50 * 1024 * 1024 }, (err, out) => {
      fs.rmSync(tmp, { force: true });
      if (err) return reject(new UnsupportedFile(`Text recognition failed: ${err.killed ? 'timed out' : err.message.split('\n')[0]}`));
      let obs; try { obs = JSON.parse(out); } catch { return reject(new UnsupportedFile('Text recognition returned no result')); }
      if (!Array.isArray(obs)) return reject(new UnsupportedFile(obs.error || 'Text recognition failed'));
      resolve(observationsToText(obs));
    });
  });
}

// Cyrillic/Greek glyphs that Vision sometimes returns for Latin ones (seen on
// macOS 26: "Px4" -> "Рх4", "6y" -> "бу"). API keys are ASCII, so inside a token
// that already mixes ASCII letters/digits with these, map them back to Latin.
const HOMOGLYPHS = {
  А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', У: 'Y', Х: 'X', Ѕ: 'S', І: 'I', Ј: 'J',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', ѕ: 's', і: 'i', ј: 'j', ԁ: 'd', һ: 'h', к: 'k', б: '6',
  Α: 'A', Β: 'B', Ε: 'E', Ζ: 'Z', Η: 'H', Ι: 'I', Κ: 'K', Μ: 'M', Ν: 'N', Ο: 'O', Ρ: 'P', Τ: 'T', Υ: 'Y', Χ: 'X',
  ο: 'o', ν: 'v', ι: 'i',
};
const HOMOGLYPH_RE = new RegExp(`[${Object.keys(HOMOGLYPHS).join('')}]`, 'g');

/** Map look-alike Cyrillic/Greek letters to Latin inside mixed-script tokens only. */
export function fixOcrHomoglyphs(text) {
  return text.replace(/\S+/g, tok => (/[A-Za-z0-9]/.test(tok) && /[^\x00-\x7F]/.test(tok))
    ? tok.replace(HOMOGLYPH_RE, c => HOMOGLYPHS[c]) : tok);
}

/** Group Vision observations into reading-order lines (top→bottom, left→right). */
export function observationsToText(obs) {
  const pages = new Map();
  for (const o of obs) { if (!pages.has(o.page)) pages.set(o.page, []); pages.get(o.page).push(o); }
  const out = [];
  for (const page of [...pages.keys()].sort((a, b) => a - b)) {
    const items = pages.get(page).sort((a, b) => (b.y + b.h / 2) - (a.y + a.h / 2));
    const lines = [];
    for (const it of items) {
      const mid = it.y + it.h / 2;
      const line = lines.find(l => Math.abs(l.mid - mid) < Math.max(l.h, it.h) * 0.5);
      if (line) line.items.push(it); else lines.push({ mid, h: it.h, items: [it] });
    }
    for (const l of lines) out.push(fixOcrHomoglyphs(l.items.sort((a, b) => a.x - b.x).map(i => i.text).join(' ')));
  }
  return out.join('\n');
}

function rtfToText(s) {
  return s.replace(/\\\r?\n/g, '\n')                       // "\" at line end = line break
    .replace(/\{\\\*[^{}]*\}/g, '')
    .replace(/\\'([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\u(-?\d+)\??/g, (m, n) => String.fromCharCode((Number(n) + 65536) % 65536))
    .replace(/\\(par|line)\b ?/g, '\n').replace(/\\tab\b ?/g, '\t')
    .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/\\([{}\\])/g, '$1').replace(/[{}]/g, '');
}

/**
 * buf → { text, kind, ocr }. Throws UnsupportedFile with a human message when
 * the format can't be read.
 */
export async function extractDocument(buf, name = 'file', { depth = 0 } = {}) {
  if (buf.length > MAX_UPLOAD) throw new UnsupportedFile('File is larger than 25 MB');
  const kind = sniff(buf, name);
  const ext = path.extname(name).toLowerCase() || '.bin';
  let res;
  switch (kind) {
    case 'text': res = { kind, text: buf.toString('utf8').replace(/^﻿/, '') }; break;
    case 'utf16le': res = { kind: 'text', text: buf.subarray(2).toString('utf16le') }; break;
    case 'utf16be': { const b = Buffer.from(buf.subarray(2)); b.swap16(); res = { kind: 'text', text: b.toString('utf16le') }; break; }
    case 'csv': res = { kind, text: rowsToTsv(parseDelimited(buf.toString('utf8').replace(/^﻿/, ''))) }; break;
    case 'rtf': res = { kind, text: rtfToText(buf.toString('latin1')) }; break;
    case 'zip': res = await zipToText(buf, name, depth); break;
    case 'image': res = { kind, text: await ocr(buf, 'image', ext), ocr: true }; break;
    case 'pdf': {
      const text = await pdfToText(buf);
      // No text layer (a scan or a "printed to image" PDF): read the pages with OCR.
      res = text.replace(/\s/g, '').length >= 20 ? { kind, text } : { kind: 'pdf-ocr', text: await ocr(buf, 'pdf', '.pdf'), ocr: true };
      break;
    }
    case 'ole': throw new UnsupportedFile('Old Office format (.doc/.xls/.ppt). Re-save it as .docx/.xlsx/.pptx, then drop it again.');
    default: throw new UnsupportedFile('Unsupported binary file type');
  }
  if (res.text.length > MAX_TEXT) res.text = res.text.slice(0, MAX_TEXT);
  return res;
}
