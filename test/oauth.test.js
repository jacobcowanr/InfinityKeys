// OAuth tokens: a safe place to keep them. Fake values only; temp home; file keystore.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome } from './helpers.js';

let home, V, O, E, B, R, C, vault;
const T = { access: 'sk-ant-oat01-FAKEoauthTEST00000000000001', refresh: 'sk-ant-ort01-FAKEoauthTEST00000000000002', secret: 'FAKEclientSECRET0000000000003' };

before(async () => {
  home = tempHome();
  V = await import('../src/core/vault.js'); O = await import('../src/core/oauth.js'); E = await import('../src/core/exporter.js');
  B = await import('../src/core/backup.js'); R = await import('../src/core/register.js'); C = await import('../src/core/crypto.js');
});
const fresh = () => { for (const f of fs.readdirSync(home)) fs.rmSync(path.join(home, f), { recursive: true, force: true }); C.resetKeyCache(); vault = new V.Vault().init(); return vault; };
const add = (o = {}) => vault.addOAuthToken({ provider: 'anthropic', name: 'Claude Code login', fields: { accessToken: T.access, refreshToken: T.refresh, scopes: 'user:inference, user:profile', clientId: 'FAKEclientid00000001', clientSecret: T.secret, expiresAt: '2030-01-15' }, notes: 'for the CLI', ...o });

test('validation: needs a token, strips "Bearer", refuses spaces and short junk, normalises scopes and expiry', () => {
  const n = (fields, extra = {}) => O.normalizeOAuth({ provider: 'github', fields, ...extra });
  assert.throws(() => n({}), /access token or a refresh token/);
  assert.throws(() => n({ clientId: 'abc' }), /access token or a refresh token/, 'a client id alone is not a token');
  assert.equal(n({ accessToken: 'Bearer ' + T.access }).fields.accessToken, T.access, 'a pasted "Bearer " prefix is removed');
  assert.throws(() => n({ accessToken: 'two words here ok' }), /one token/);
  assert.throws(() => n({ accessToken: 'line1\nline2xxxxxxxx' }), /one token/);
  assert.throws(() => n({ accessToken: 'short' }), /too short/);
  assert.equal(n({ refreshToken: T.refresh }).fields.accessToken, '', 'a refresh token alone is allowed');
  assert.equal(n({ accessToken: T.access, scopes: 'a, b  c,d' }).fields.scopes, 'a b c d');
  assert.equal(n({ accessToken: T.access, expiresAt: '2030-01-15' }).fields.expiresAt, '2030-01-15T00:00:00.000Z');
  assert.throws(() => n({ accessToken: T.access, expiresAt: 'next tuesday-ish' }), /Expiry must be a date/);
  assert.equal(O.normalizeOAuth({ provider: 'nonsense', fields: { accessToken: T.access } }).provider, 'custom', 'unknown provider becomes custom');
  assert.match(O.normalizeOAuth({ provider: 'github', fields: { accessToken: T.access } }).name, /GitHub token/, 'a default name is filled in');
});

test('the public view masks every secret and reports expiry', () => {
  const now = Date.parse('2030-01-01T00:00:00Z');
  const p = O.publicOAuth(O.newOAuthToken({ provider: 'anthropic', fields: { accessToken: T.access, refreshToken: T.refresh, clientSecret: T.secret, clientId: 'FAKEclientid00000001', expiresAt: '2030-01-10' } }), now);
  const text = JSON.stringify(p);
  for (const s of [T.access, T.refresh, T.secret]) assert.ok(!text.includes(s), 'no raw token in the public view');
  assert.match(p.fields.accessToken, /^•+0001$/); assert.deepEqual(p.has, { accessToken: true, refreshToken: true, clientId: true, clientSecret: true, scopes: false, expiresAt: true });
  assert.equal(p.expiry.state, 'soon'); assert.equal(p.expiry.daysLeft, 9);
  assert.equal(O.expiryInfo('2029-12-01', now).state, 'expired');
  assert.equal(O.expiryInfo('2031-06-01', now).state, 'ok');
  assert.equal(O.expiryInfo('', now).state, 'none');
});

test('vault: add, duplicate refusal, edit (blank keeps a secret, null clears one), remove', () => {
  fresh();
  const a = add(); assert.equal(a.provider, 'anthropic'); assert.equal(vault.listOAuthTokens().length, 1);
  assert.throws(() => add({ name: 'again' }), /already in the vault/);
  assert.throws(() => vault.addOAuthToken({ provider: 'github', fields: { accessToken: 'ghu_other00000000000000000' + 'x', refreshToken: T.refresh } }), /already in the vault/, 'same refresh token counts as the same token');
  const u = vault.updateOAuthToken(a.id, { name: 'Renamed', fields: { accessToken: '', scopes: 'one two', refreshToken: null } });
  assert.equal(u.name, 'Renamed'); assert.equal(u.fields.scopes, 'one two'); assert.equal(u.has.refreshToken, false, 'null clears a field');
  assert.equal(vault.getOAuthToken(a.id).fields.accessToken, T.access, 'a blank secret keeps the stored value');
  assert.throws(() => vault.updateOAuthToken(a.id, { fields: { accessToken: null } }), /access token or a refresh token/, 'cannot remove the last token');
  assert.equal(vault.getOAuthToken('renamed').id, a.id, 'found by name');
  assert.equal(vault.removeOAuthToken(a.id), true); assert.equal(vault.listOAuthTokens().length, 0);
  assert.equal(vault.removeOAuthToken(a.id), false);
});

test('tokens are not API keys: not in keys, not in the chain, not in unique-key or gateway data', () => {
  fresh(); add();
  const d = vault.read();
  assert.equal(d.keys.length, 0); assert.equal(d.chain.length, 0);
  assert.ok(!JSON.stringify(vault.getSettings()).includes(T.access));
});

test('stored encrypted: the token never appears in vault.enc as text', () => {
  fresh(); add();
  const raw = fs.readFileSync(path.join(home, 'vault.enc'), 'utf8');
  for (const s of [T.access, T.refresh, T.secret]) assert.ok(!raw.includes(s));
});

test('export and import round-trip, plain and encrypted; an existing token is skipped', () => {
  fresh(); add();
  const payload = E.buildExport(vault.read());
  assert.equal(payload.oauthTokens.length, 1); assert.equal(payload.oauthTokens[0].fields.accessToken, T.access);
  const enc = E.encryptExport(payload, 'correct horse battery');
  assert.ok(!enc.includes(T.access) && !enc.includes(T.refresh), 'the encrypted file hides the tokens');
  assert.equal(JSON.parse(enc).counts.oauthTokens, 1);
  assert.equal(E.readExport(enc, 'correct horse battery').oauthTokens.length, 1);
  assert.equal(E.readExport(JSON.stringify(payload)).oauthTokens.length, 1, 'plain file too');
  assert.throws(() => E.readExport(enc, 'wrong password here'), /Wrong export password/);
  assert.equal(E.importExport(vault, E.readExport(enc, 'correct horse battery')).oauthTokens, 0, 'already stored: skipped');
  fresh();
  assert.equal(E.importExport(vault, E.readExport(enc, 'correct horse battery')).oauthTokens, 1);
  assert.equal(vault.getOAuthToken('Claude Code login').fields.refreshToken, T.refresh);
  const old = { ...payload }; delete old.oauthTokens;
  assert.deepEqual(E.readExport(JSON.stringify(old)).oauthTokens, [], 'an export from before this existed still reads');
});

test('backup and restore keep tokens (merge adds missing ones, replace restores them)', () => {
  fresh(); add();
  const file = path.join(home, 'b.ikbackup'); B.writeBackup(vault, file, 'a long backup passphrase');
  const blob = fs.readFileSync(file, 'utf8');
  assert.ok(!blob.includes(T.access)); assert.equal(JSON.parse(blob).counts.oauthTokens, 1);
  assert.equal(B.restoreBackup(vault, blob, 'a long backup passphrase', { mode: 'merge' }).oauthTokens, 0, 'already there: nothing added');
  vault.removeOAuthToken(vault.listOAuthTokens()[0].id);
  assert.equal(B.restoreBackup(vault, blob, 'a long backup passphrase', { mode: 'merge' }).oauthTokens, 1);
  assert.equal(vault.listOAuthTokens().length, 1);
  vault.removeOAuthToken(vault.listOAuthTokens()[0].id);
  assert.equal(B.restoreBackup(vault, blob, 'a long backup passphrase', { mode: 'replace' }).oauthTokens, 1);
  assert.equal(vault.getOAuthToken('Claude Code login').fields.accessToken, T.access);
});

test('the key register lists tokens by name, provider, scopes and expiry, never a value', () => {
  fresh(); add();
  const md = R.buildRegister(vault.read(), { profileName: 'Default' });
  assert.match(md, /## OAuth tokens/); assert.match(md, /Claude Code login/); assert.match(md, /user:inference user:profile/); assert.match(md, /2030-01-15/);
  assert.match(md, /\| OAuth tokens \| 1 \|/);
  for (const s of [T.access, T.refresh, T.secret, 'FAKEclientid00000001', '••••']) assert.ok(!md.includes(s), 'no token material in the register');
});
