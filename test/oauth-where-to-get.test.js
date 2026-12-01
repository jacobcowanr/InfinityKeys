// Where an OAuth token comes from: providers say so, and a key named like an OAuth token never sends you to the API-keys page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OAUTH_PROVIDERS } from '../src/core/oauth.js';

const app = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');

test('Anthropic tokens come from `claude setup-token`, not a web page', () => {
  const a = OAUTH_PROVIDERS.find(p => p.id === 'anthropic').get;
  assert.equal(a.command, 'claude setup-token');
  assert.equal(a.url, undefined);
});

test('every provider link is https, and every provider has an explanation or a link', () => {
  for (const p of OAUTH_PROVIDERS.filter(x => x.id !== 'custom')) {
    assert.ok(p.get && (p.get.note || p.get.url || p.get.command), `${p.id} says where to get it`);
    if (p.get.url) assert.match(p.get.url, /^https:\/\//, p.id);
  }
});

test('wiring: OAuth-named keys get "Where to get it" instead of the API key page, in rows, the key table, Swap and the main process', () => {
  assert.match(app, /looksOAuth\(b\.name\) \? oauthGetBtn\(b\)/);
  assert.match(app, /looksOAuth\(r\.name\) \? oauthGetBtn\(r\)/);
  assert.match(app, /isBad\(k\) && looksOAuth\(k\.name\)/);
  assert.match(app, /if \(looksOAuth\(k\.name\)\) return oauthModal\(null/);
  assert.match(app, /case 'oauthFromKey'/);
  assert.match(main, /if \(looksOAuthName\(k\.name\)\) return null;/);
});
