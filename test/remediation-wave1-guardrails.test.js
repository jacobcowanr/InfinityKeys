// Wave 1 guardrail control regressions A1–A4. Synthetic fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyGuardrails, guardrailSettings, GUARD_DEFAULTS } from '../src/core/guardrails.js';
import { tempHome } from './helpers.js';

const KEY = 'my-saved-key-00000000000';
const secrets = [{ value: KEY, label: 'Groq' }];
const PATTERN = 'sk-fakePatternKey00000000000001';
const AWS = 'AKIAIOSFODNN7EXAMPLE';
const MEDIA = 'QUFBQUFBQUFBQUFBQUFBQUFB';

test('A1: a fake base64 envelope in tool input cannot hide a saved key', () => {
  const body = { messages: [{ role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'lookup', input: { type: 'base64', data: KEY } }] }] };
  const r = applyGuardrails(body, { secrets: 'block' }, { secrets });
  assert.equal(r.blocked, 'secrets');
  assert.ok(!JSON.stringify(r.body).includes(KEY) || r.blocked === 'secrets');
});

test('A1: legitimate image bytes stay sealed, and a saved key inside them fails closed', () => {
  const clean = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: MEDIA } }] }] };
  const sealed = applyGuardrails(clean, { secrets: 'redact' }, { secrets });
  assert.equal(sealed.body.messages[0].content[0].source.data, MEDIA);
  assert.equal(sealed.blocked, null);
  const dirty = { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: KEY } }] }] };
  const hit = applyGuardrails(dirty, { secrets: 'redact' }, { secrets });
  assert.equal(hit.body.messages[0].content[0].source.data, KEY);
  assert.equal(hit.blocked, 'secrets');
});

test('A1: tool-result data that is not a media envelope is scanned', () => {
  const body = { contents: [{ functionResponse: { name: 'lookup', response: { type: 'base64', data: KEY } } }] };
  const r = applyGuardrails(body, { secrets: 'redact' }, { secrets });
  assert.ok(!JSON.stringify(r.body).includes(KEY));
});

test('A2: url, name, user and metadata get pattern and PII scans; structural type stays intact', () => {
  const body = {
    model: 'm',
    metadata: { note: PATTERN, mail: 'jane@example.com' },
    messages: [{ role: 'user', name: 'jane@example.com', content: [{ type: 'image', source: { type: 'url', url: `https://x.example/?k=${AWS}` } }] }]
  };
  const r = applyGuardrails(body, { secrets: 'redact', pii: 'redact' }, { secrets: [] });
  const dumped = JSON.stringify(r.body);
  assert.ok(!dumped.includes(PATTERN));
  assert.ok(!dumped.includes(AWS));
  assert.ok(!dumped.includes('jane@example.com'));
  assert.equal(r.body.messages[0].content[0].type, 'image');
  assert.equal(r.body.messages[0].role, 'user');
});

test('A2: nested saved keys in excluded tool documents are still caught', () => {
  const body = { tools: [{ type: 'function', function: { name: 'f', description: `use ${KEY}` } }], messages: [{ role: 'user', content: 'hi' }] };
  const r = applyGuardrails(body, { secrets: 'redact' }, { secrets });
  assert.ok(!JSON.stringify(r.body).includes(KEY));
});

test('A3: missing modes keep documented defaults; unknown modes fail closed to block', () => {
  assert.deepEqual(guardrailSettings(), GUARD_DEFAULTS);
  assert.deepEqual(guardrailSettings({ secrets: 'blokc', pii: 'nope', injection: 'maybe' }), { secrets: 'block', pii: 'block', injection: 'block' });
  const body = { messages: [{ role: 'user', content: PATTERN }] };
  assert.equal(applyGuardrails(body, { secrets: 'blokc' }, { secrets: [] }).blocked, 'secrets');
  assert.equal(applyGuardrails(body, {}, { secrets: [] }).blocked, 'secrets');
});

test('A4: structures deeper than 64 fail closed instead of skipping the scan', () => {
  let nest = { note: KEY };
  for (let i = 0; i < 70; i++) nest = { child: nest };
  const r = applyGuardrails({ messages: [{ role: 'user', content: nest }] }, { secrets: 'redact' }, { secrets });
  assert.equal(r.blocked, 'secrets');
  assert.ok(r.counts.secrets >= 1);
});

test('A4: prefix patterns follow the live catalog and ignore feed-invented prefixes', async (t) => {
  const home = tempHome(); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const { loadProviders } = await import('../src/core/providers.js');
  const { providersCacheFile } = await import('../src/core/paths.js');
  const bundled = loadProviders().providers.find(p => (p.keyPrefixes || []).includes('sk-')) || loadProviders().providers.find(p => (p.keyPrefixes || []).length);
  assert.ok(bundled, 'catalog exposes at least one key prefix');
  const prefix = bundled.keyPrefixes[0];
  const live = `${prefix}fakeCatalogKey0000000001`;
  const first = applyGuardrails({ messages: [{ role: 'user', content: live }] }, { secrets: 'redact' }, { secrets: [] });
  assert.ok(!JSON.stringify(first.body).includes(live));
  fs.writeFileSync(providersCacheFile(), JSON.stringify({
    version: '2099-01-02',
    providers: [{ id: 'feedonly', name: 'Feed Only', keyPrefixes: ['zz-'], openaiBaseUrl: 'https://trusted.example/v1' }]
  }));
  const invented = 'zz-fakeCatalogKey0000000001';
  const afterFeed = applyGuardrails({ messages: [{ role: 'user', content: invented }] }, { secrets: 'redact' }, { secrets: [] });
  assert.ok(JSON.stringify(afterFeed.body).includes(invented), 'feed cannot add key prefixes');
  const again = applyGuardrails({ messages: [{ role: 'user', content: live }] }, { secrets: 'redact' }, { secrets: [] });
  assert.ok(!JSON.stringify(again.body).includes(live), 'bundled prefixes still match after a catalog reload');
});
