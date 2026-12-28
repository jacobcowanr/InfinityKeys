// "Checking…": the checker reports which keys are being checked right now, whoever asked for the check.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault, checker;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); checker = await import('../src/core/checker.js'); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('a key is "checking" for exactly as long as its check runs, for single and all-key checks', async () => {
  const v = new Vault().init();
  const a = v.addKey({ name: 'A_KEY', provider: 'custom', secret: 'fake-secret-aaaa-0000', baseUrl: 'https://example.test/v1', check: { url: 'https://example.test/models' } });
  const b = v.addKey({ name: 'B_KEY', provider: 'custom', secret: 'fake-secret-bbbb-0000', baseUrl: 'https://example.test/v1', check: { url: 'https://example.test/models' } });
  const seen = []; const off = checker.onCheckingChange(ids => seen.push([...ids].sort()));
  let release; const gate = new Promise(r => (release = r));
  const fetchImpl = async () => { await gate; return new Response('{}', { status: 200 }); };
  const p = checker.checkOne(v, a.id, { fetchImpl });
  assert.deepEqual(checker.checkingIds(), [a.id], 'the key is listed while its request is in flight');
  release(); await p;
  assert.deepEqual(checker.checkingIds(), [], 'and not after');
  const all = await checker.checkAllKeys(v, { fetchImpl });
  assert.equal(all.length, 2); assert.deepEqual(checker.checkingIds(), []);
  assert.ok(seen.some(x => x.length === 1 && x[0] === a.id), 'listeners hear about it');
  assert.ok(seen.some(x => x.includes(a.id) && x.includes(b.id)), 'all-key checks run several at once');
  off();
});

test('a check that throws still clears "checking"', async () => {
  const v = new Vault();
  const k = v.addKey({ name: 'C_KEY', provider: 'custom', secret: 'fake-secret-cccc-0000', baseUrl: 'https://example.test/v1', check: { url: 'https://example.test/models' } });
  await checker.checkOne(v, k.id, { fetchImpl: async () => { throw new Error('boom'); } });
  assert.deepEqual(checker.checkingIds(), []);
});

test('wiring: main pushes keys:checking, the preload allows it, and the vault shows "Checking…"', () => {
  const rd = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(rd('../src/main/main.js'), /onCheckingChange\(ids => send\('keys:checking', ids\)\)/);
  assert.match(rd('../src/main/preload.cjs'), /'keys:checking'/);
  const app = rd('../src/renderer/app.js');
  assert.match(app, /\$\{esc\(tr\('Checking…'\)\)\}<\/span>/);
  assert.match(app, /badge\(k\.status\?\.state, k\.id\)/);
});
