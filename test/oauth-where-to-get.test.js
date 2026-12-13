// Where an OAuth token comes from: providers say so, and a key named like an OAuth token never sends you to the API-keys page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OAUTH_PROVIDERS } from '../src/core/oauth.js';
import { tokenProviderFor } from '../src/renderer/token-kind.js';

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

test('Cloudflare is selectable as an API token provider and both provider pickers are searchable', () => {
  const cloudflare = OAUTH_PROVIDERS.find(p => p.id === 'cloudflare');
  assert.equal(cloudflare?.name, 'Cloudflare API token');
  assert.equal(cloudflare?.get.url, 'https://dash.cloudflare.com/profile/api-tokens');
  assert.equal(tokenProviderFor('CLOUDFLARE_API_TOKEN'), 'cloudflare');
  assert.match(app, /providerSearchPicker\('fProvider'\)/);
  assert.match(app, /providerSearchPicker\('oProv'\)/);
  assert.match(app, /data-provider-search-menu/);
  assert.match(app, /drawProviderSearch\('fProvider'/);
  assert.match(app, /drawProviderSearch\('oProv'/);
});

test('wiring: OAuth-named keys get "Where to get it" instead of the API key page, in rows, the key table, Swap and the main process', () => {
  assert.match(app, /looksOAuth\(b\.name\) \? oauthGetBtn\(b\)/);
  assert.match(app, /looksOAuth\(r\.name\) \? oauthGetBtn\(r\)/);
  assert.match(app, /isBad\(k\) && looksOAuth\(k\.name\)/);
  assert.match(app, /if \(looksOAuth\(k\.name\)\) return oauthModal\(null/);
  assert.match(app, /case 'oauthFromKey'/);
  assert.match(main, /if \(looksOAuthName\(k\.name\)\) return null;/);
});

test('OpenClaw is in the tokens provider list, named tokens file under it, and each card band keeps its own buttons', () => {
  const p = OAUTH_PROVIDERS.find(x => x.id === 'openclaw');
  assert.ok(p, 'openclaw is listed');
  assert.equal(p.name, 'OpenClaw');
  assert.ok(p.get.note, 'it says where the token comes from');
  assert.doesNotMatch(app, /serverControls\(k, esc, tr\)/, 'the card places the server strip and the link button separately');
  assert.match(app, /serverCardParts\(k, esc, tr\)/);
  assert.match(app, /\$\{srv\.panel\}\s*<div class="keycard-foot">/, 'the server strip sits above the key row');
  const css = fs.readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /keycard-btns/, 'no stacked button rows');
});
