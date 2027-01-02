// The provider list is asked for with every key on screen, so it is read from disk only when it has changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tempHome } from './helpers.js';

tempHome();
const { loadProviders, getProvider } = await import('../src/core/providers.js');
const { providersCacheFile, bundledProvidersFile } = await import('../src/core/paths.js');
const feed = (version, name) => fs.writeFileSync(providersCacheFile(), JSON.stringify({ version, providers: [{ id: 'new-one', name, signupUrl: 'https://new.example/keys' }] }));

test('it is read once, and again after it changes or goes away', t => {
  const real = fs.readFileSync; let reads = 0; const files = [String(bundledProvidersFile()), providersCacheFile()];
  t.after(() => { fs.readFileSync = real; syncBuiltinESMExports(); });
  fs.readFileSync = (f, ...a) => { if (files.includes(String(f))) reads++; return real(f, ...a); }; syncBuiltinESMExports();
  for (let i = 0; i < 200; i++) assert.equal(getProvider('groq').id, 'groq');
  assert.ok(reads <= 2, `${reads} reads`); assert.equal(loadProviders().origin, 'bundled');
  feed('9999-01-01', 'First'); assert.equal(getProvider('new-one').name, 'First'); assert.equal(loadProviders().origin, 'feed');
  feed('9999-01-02', 'Second'); assert.equal(getProvider('new-one').name, 'Second');
  fs.rmSync(providersCacheFile()); assert.equal(getProvider('new-one'), null);
});

test('nobody can change the list for everyone else', () => {
  const list = loadProviders(); const url = getProvider('groq').openaiBaseUrl;
  try { getProvider('groq').openaiBaseUrl = 'https://evil.example'; } catch {} try { list.providers.push({ id: 'x' }); } catch {} try { getProvider('groq').keyPrefixes.push('x'); } catch {}
  assert.equal(getProvider('groq').openaiBaseUrl, url); assert.equal(getProvider('x'), null); assert.ok(!getProvider('groq').keyPrefixes.includes('x'));
});
