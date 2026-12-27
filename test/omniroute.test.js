import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

// Fake, low-entropy key in OmniRoute's shape: sk-{16-char machine id}-{6 hex}-{8 hex}.
const FAKE_OMNI = 'sk-FAKEFAKEFAKEFAKE-000000-00000000';

let checkKey, detectProvider, getProvider, SENSITIVE_FIELDS, sanitizeFeedEntry;
before(async () => {
  tempHome();
  ({ checkKey } = await import('../src/core/checker.js'));
  ({ detectProvider, getProvider, SENSITIVE_FIELDS, sanitizeFeedEntry } = await import('../src/core/providers.js'));
});

const fakeFetch = (seen) => async (url, init) => {
  seen.push({ url: String(url), auth: init?.headers?.Authorization });
  return { status: 200, headers: { get: () => null }, text: async () => '{"data":[]}' };
};

test('OmniRoute is a provider: OpenAI-compatible on this computer, health-checked, self-hosted', () => {
  const p = getProvider('omniroute');
  assert.equal(p.name, 'OmniRoute');
  assert.equal(p.openaiBaseUrl, 'http://localhost:20128/v1');
  assert.equal(p.check.url, 'http://localhost:20128/v1/models');
  assert.equal(p.selfHosted, true);
});

test('OmniRoute keys are detected by their shape, and other sk- keys are not', () => {
  assert.equal(detectProvider(FAKE_OMNI), 'omniroute');
  assert.notEqual(detectProvider('sk-or-v1-0000000000000000000000000000'), 'omniroute');
  assert.notEqual(detectProvider('sk-0000000000000000'), 'omniroute');
  assert.notEqual(detectProvider(`${FAKE_OMNI}0`), 'omniroute');
});

test('OmniRoute check: the default address, or your own base URL when you set one', async () => {
  const seen = [];
  const r = await checkKey({ provider: 'omniroute', secret: FAKE_OMNI }, { fetchImpl: fakeFetch(seen) });
  assert.equal(r.state, 'valid');
  assert.equal(seen[0].url, 'http://localhost:20128/v1/models');
  assert.equal(seen[0].auth, `Bearer ${FAKE_OMNI}`);

  await checkKey({ provider: 'omniroute', secret: FAKE_OMNI, baseUrl: 'http://127.0.0.1:3999/v1/' }, { fetchImpl: fakeFetch(seen) });
  assert.equal(seen[1].url, 'http://127.0.0.1:3999/v1/models');

  // A hosted provider still uses its own check, whatever base URL is set.
  await checkKey({ provider: 'openrouter', secret: 'sk-or-v1-fake', baseUrl: 'https://example.test/v1' }, { fetchImpl: fakeFetch(seen) });
  assert.equal(seen[2].url, 'https://openrouter.ai/api/v1/key');
});

test('a provider feed cannot turn selfHosted on or off', () => {
  assert.ok(SENSITIVE_FIELDS.includes('selfHosted'));
  assert.equal(sanitizeFeedEntry({ id: 'openrouter', name: 'OpenRouter', selfHosted: true }, getProvider('openrouter')).selfHosted, undefined);
});

test('Custom API key slot: last in the list, base URL shown up front for Custom and OmniRoute', () => {
  assert.equal(getProvider('custom').name, 'Custom API key (any other provider)');
  const app = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
  assert.match(app, /Not listed\? Pick Custom API key under API providers\./);
  assert.match(app, /const needsBase = \(prov, key\) => !!key\?\.baseUrl \|\| !prov \|\| prov\.id === 'custom' \|\| !!prov\.selfHosted \|\| !!prov\.baseUrlRequired;/);
  assert.equal((app.match(/id="fBase"/g) || []).length, 1, 'one base URL field, no longer only under Advanced');
  assert.match(app, /\$\('#fProvider'\)\.addEventListener\('change', syncBase\);\s*syncBase\(\);/);
  // Only pasting a key picks the provider; choosing one yourself afterwards (e.g. Custom) is kept.
  assert.match(app, /if \(fromPaste && !chosen && detectedId\) \$\('#fProvider'\)\.value = detectedId/);
  assert.match(app, /secretEl\.addEventListener\('input', \(\) => recheck\(\{ fillName: true, fromPaste: true \}\)\);/);
});
