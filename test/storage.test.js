// Free cloud storage directory: valid data, https-only links, wiring into the Free Providers page.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let P, C;
before(async () => { tempHome(); P = await import('../src/core/providers.js'); C = await import('../src/core/cloud.js'); });

test('the bundled list loads, ids are unique, and every link is https', () => {
  const { storage } = P.loadStorage();
  assert.ok(storage.length >= 10);
  assert.equal(new Set(storage.map(s => s.id)).size, storage.length);
  for (const s of storage) {
    assert.match(s.signupUrl, /^https:\/\//, `${s.id} signup link`);
    if (s.keysUrl) assert.match(s.keysUrl, /^https:\/\//, `${s.id} keys link`);
    assert.ok(s.free, `${s.id} says what is free`);
  }
});

test('object-storage entries that map to a saved-credential type use a real one', () => {
  const ids = new Set(C.CLOUD_PROVIDERS.map(p => p.id));
  for (const s of P.loadStorage().storage.filter(s => s.cloudId)) assert.ok(ids.has(s.cloudId), s.cloudId);
});

test('file-sync services are labelled as having no API keys and offer no key link', () => {
  for (const s of P.loadStorage().storage.filter(s => s.kind === 'drive')) { assert.equal(s.keysUrl, ''); assert.equal(s.cloudId, ''); }
});

test('non-https links in the data file are dropped', () => {
  const file = path.join(ROOT, 'data', 'storage.json');
  const orig = fs.readFileSync(file, 'utf8');
  try {
    fs.writeFileSync(file, JSON.stringify({ version: '1', storage: [{ id: 'x', name: 'X', free: '1 GB', signupUrl: 'javascript:alert(1)', keysUrl: 'http://example.com' }] }));
    const [x] = P.loadStorage().storage;
    assert.equal(x.signupUrl, ''); assert.equal(x.keysUrl, '');
  } finally { fs.writeFileSync(file, orig); }
});

test('wiring: IPC handler, Free Providers page section, Add credential preset', () => {
  const main = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  assert.match(main, /handle\('storage:list', \(\) => loadStorage\(\)\)/);
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /storageSection\(q, sList\)/);
  assert.match(app, /value="storage" \$\{storageOnly \? 'selected' : ''\}>\$\{esc\(tr\('cloud storage'\)\)\} \(\$\{sPool\.length\}\)/, 'cloud storage is a category in the dropdown');
  assert.match(app, /Free cloud storage/);
  assert.match(app, /case 'cloudAddFor': return cloudModal\(null, b\.dataset\.cloud\)/);
  assert.match(app, /const prov = c\?\.provider \|\| preset \|\| 'cloudflare-r2'/);
});

test('Free Providers category menu only lists categories that have matches, with counts', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /const catCount = \{\}; for \(const p of pool\)/);
  assert.match(app, /if \(storageOnly && !sPool\.length\) provFilter\.cat = 'all'/, 'a selected storage category with no storage entries resets to All');
  assert.match(app, /if \(provFilter\.cat !== 'all' && !storageOnly && !catCount\[provFilter\.cat\]\) provFilter\.cat = 'all'/, 'a category that empties out resets to All');
  assert.match(app, /value="\$\{esc\(c\)\}" \$\{c === provFilter\.cat/, 'option value is the plain category name, not the label with a count');
  // with the bundled data: every category offered under "Free only" has at least one free provider
  const ps = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/providers.json'), 'utf8')).providers.filter(p => p.id !== 'custom' && p.free);
  const cats = new Set(ps.map(p => p.category));
  assert.ok(cats.has('llm') && cats.has('search') && cats.has('media'), 'the free speech providers (Speechify, Rime, ...) put media on the menu');
});

test('providers whose free tier is actually paid are not listed as free; OpenRouter defaults to the free router', () => {
  const ps = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/providers.json'), 'utf8')).providers;
  const by = Object.fromEntries(ps.map(p => [p.id, p]));
  for (const id of ['opencode', 'reka', 'sail', 'huggingface', 'ollama']) {
    assert.equal(by[id].free, false, `${id} is paid / payment-gated, so it must not be offered as free`);
  }
  assert.equal(by['openrouter'].defaultModel, 'openrouter/free', 'OpenRouter default model must never be a route that can bill credits');
  assert.match(by['openrouter'].freeTier, /:free/, 'OpenRouter note tells the user which models are free');
});

test('provider/storage card buttons wrap instead of running off the card', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8'), /\.prov \.actions \{[^}]*flex-wrap: wrap/);
});

test('empty vault: the Vault page explains itself and points to Import, Paste, Add and the free providers', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  // Home has its own empty-state heading. Check the Vault's controls specifically.
  const start = app.indexOf('  vault() {');
  assert.ok(start > 0);
  const i = app.indexOf('Your vault is empty', start);
  assert.ok(i > 0);
  const block = app.slice(i, i + 900);
  for (const act of ['data-act="import"', 'data-act="paste"', 'data-act="add"', 'data-goto="providers"']) assert.ok(block.includes(act), act);
});
