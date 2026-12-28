// What a key row is allowed to say. Fake strings only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { statusLine, providerBit, shortProviderName, visibleTags } from '../src/renderer/status-line.js';

test('status text drops provider essays, key echoes and help URLs', () => {
  const essay = 'Rejected by provider (revoked, expired or wrong key) — Incorrect API key provided: sk-proj-****FAKE. You can find your API key at https://platform.openai.com/account/api-keys.';
  assert.equal(statusLine(essay), 'Rejected by provider (revoked, expired or wrong key)');
  assert.equal(statusLine('Incorrect API key provided: sk-proj-****FAKE. You can find your API key at https://example.test/keys.'),
    'Rejected by provider (revoked, expired or wrong key)');
  assert.equal(statusLine('Key works'), 'Key works');
  assert.equal(statusLine('Could not reach provider: timeout'), 'Could not reach provider: timeout');
  assert.ok(!statusLine(essay).includes('sk-'));
  assert.ok(!statusLine(essay).includes('http'));
});

test('a key does not repeat its provider or carry capability stamps', () => {
  assert.equal(shortProviderName('Google AI Studio (Gemini)'), 'Google AI Studio');
  assert.equal(shortProviderName('GitHub (Models + API)'), 'GitHub');
  assert.equal(providerBit('OpenAI (old)', 'OpenAI'), '');
  assert.equal(providerBit('GitHub token (n8n)', 'GitHub (Models + API)'), '');
  assert.equal(providerBit('Work laptop', 'Groq'), 'Groq');
  assert.deepEqual(visibleTags(['prod', 'OpenAI-compatible', 'chain-ready', 'openai compatible']), ['prod']);
});

test('the vault row uses the short status and does not put the raw provider reply in a tooltip', () => {
  const app = fs.readFileSync(path.join(import.meta.dirname, '..', 'src/renderer/app.js'), 'utf8');
  assert.match(app, /statusText\(k\.status\?\.message\)/);
  assert.match(app, /const statusText = \(message\) => tr\(statusLine\(/);
  assert.match(app, /providerBit\(name, provName\(providerId\)\)/);
  assert.match(app, /keyMeta\(k\.name, k\.provider, k\)/);
  assert.doesNotMatch(app, /title="\$\{esc\(k\.status\?\.message\)\}"/);
  assert.doesNotMatch(app, /title="\$\{esc\(b\.message\)\}"/);
});
