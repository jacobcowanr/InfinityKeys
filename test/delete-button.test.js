// Every place that lists a saved key offers Delete, and deleting also drops it from the chain.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempHome } from './helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let V;
before(async () => { tempHome(); V = await import('../src/core/vault.js'); });

test('Delete button in the key table, swap list, rotation list and tagged token list', () => {
  const app = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');
  const count = (app.match(/data-act="delete" data-id="\$\{esc\((k|b|r)\.id\)\}"/g) || []);
  assert.equal(count.length, 4, 'table row, swap row, rotation row, tagged token row');
  assert.match(app, /case 'delete': \{[\s\S]*?confirm\([\s\S]*?keys:remove/, 'asks before deleting');
});

test('removeKey deletes the key and takes it out of the chain', () => {
  const v = new V.Vault().init();
  const a = v.addKey({ name: 'A', provider: 'groq', secret: 'gsk_FAKEdelTEST000000000000000001' });
  const b = v.addKey({ name: 'B', provider: 'groq', secret: 'gsk_FAKEdelTEST000000000000000002' });
  v.setChain([{ keyId: a.id }, { keyId: b.id }]);
  assert.equal(v.removeKey(a.id), true);
  assert.deepEqual(v.listKeys().map(k => k.name), ['B']);
  assert.deepEqual(v.getChain().map(c => c.keyId), [b.id]);
  assert.equal(v.removeKey('nope'), false);
});
