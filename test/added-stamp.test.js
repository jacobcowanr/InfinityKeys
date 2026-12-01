// Every key is stamped with the date and time it was added, by the vault itself, and the UI shows it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

let home, Vault;
before(async () => { home = tempHome(); ({ Vault } = await import('../src/core/vault.js')); });
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('a new key gets an ISO date and time at the moment it is added, and the list exposes it', () => {
  const v = new Vault().init();
  const t0 = Date.now();
  v.addKey({ name: 'STAMPED_KEY', provider: 'custom', secret: 'fake-secret-stamp-0000' });
  const k = v.listKeys().find(x => x.name === 'STAMPED_KEY');
  assert.match(k.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/);
  assert.ok(Math.abs(Date.parse(k.createdAt) - t0) < 5000, 'stamped at upload time');
  assert.ok(!('secret' in k));
});

test('an extra stamp passed in cannot backdate a new key', () => {
  const v = new Vault();
  v.addKey({ name: 'TRY_BACKDATE', provider: 'custom', secret: 'fake-secret-back-0000', createdAt: '2001-01-01T00:00:00Z' });
  assert.ok(Date.parse(v.listKeys().find(x => x.name === 'TRY_BACKDATE').createdAt) > Date.parse('2020-01-01'));
});

test('wiring: the vault table, OAuth tokens and cloud credentials show "Added <date, time>"', () => {
  const app = fs.readFileSync(new URL('../src/renderer/app.js', import.meta.url), 'utf8');
  assert.match(app, /\$\{addedLine\(k\.createdAt\)\}/);
  assert.match(app, /addedLine\(t\.createdAt\)/);
  assert.match(app, /addedLine\(c\.createdAt\)/);
});
