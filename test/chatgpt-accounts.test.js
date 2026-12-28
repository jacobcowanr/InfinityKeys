// ChatGPT accounts in the vault: kept on this computer, out of backups, and never handed to the page.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { Vault } from '../src/core/vault.js';
import { vaultFile } from '../src/core/paths.js';
import { decryptBackup, encryptBackup, restoreBackup } from '../src/core/backup.js';
import { CONFIRM_PHRASE, removeAllData } from '../src/core/wipe.js';
import { clearTokens, hostId, publicAccounts, removeAccount, saveSignIn, saveTokens, setActive, setState, setWelcomed } from '../src/core/chatgpt-accounts.js';

const PASS = 'a long passphrase', SECRETS = /fake-access|fake-refresh|fake-id|oaiapp_|user-1|urn:uuid/;
const ALL = ['openid', 'chatgpt.tokens.use.direct'];
const tokens = (n = 1, o = {}) => ({ accessToken: `fake-access-${n}`, refreshToken: `fake-refresh-${n}`, idToken: `fake-id-${n}`, scopes: ALL, expiresAt: n * 1000, ...o });
const signedIn = (o = {}) => ({ clientId: 'oaiapp_1', subject: 'user-1', email: 'a@example.com', tokens: tokens(), ...o });
let vault; const plan = () => vault.read().chatgptPlan;
beforeEach(() => { tempHome(); vault = new Vault().init(); });

test('a new vault has room for accounts, and the computer keeps one ID', () => {
  assert.deepEqual(plan(), { hostId: '', activeId: '', accounts: [] });
  const id = hostId(vault); assert.match(id, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(hostId(vault), id); assert.equal(plan().hostId, id);
});

test('signing in saves the account, encrypted, and makes it the active one', () => {
  const a = saveSignIn(vault, signedIn()); assert.equal(a.state, 'connected'); assert.equal(a.planEnabled, true); assert.equal(plan().activeId, a.id);
  assert.doesNotMatch(fs.readFileSync(vaultFile(), 'utf8'), SECRETS);
  const b = saveSignIn(vault, signedIn({ subject: 'user-2', email: 'b@example.com' })); assert.equal(plan().activeId, b.id); assert.equal(plan().accounts.length, 2);
  setActive(vault, a.id); assert.equal(plan().activeId, a.id); assert.throws(() => setActive(vault, 'nobody'), /not found/);
});

test('the same person signing in again updates the same account', () => {
  const a = saveSignIn(vault, signedIn()); setWelcomed(vault, a.id); setState(vault, a.id, 'signin');
  const again = saveSignIn(vault, signedIn({ email: 'new@example.com', tokens: tokens(2) }), { expectId: a.id });
  assert.equal(again.id, a.id); assert.equal(plan().accounts.length, 1); assert.equal(again.accessToken, 'fake-access-2'); assert.equal(again.email, 'new@example.com'); assert.equal(again.state, 'connected'); assert.equal(again.welcomed, true);
});

test('a different person cannot take over a saved account', () => {
  saveSignIn(vault, signedIn()); const before = plan();
  assert.throws(() => saveSignIn(vault, signedIn({ subject: 'user-2', tokens: tokens(2) }), { expectId: before.activeId }), e => e.code === 'identity');
  assert.throws(() => saveSignIn(vault, signedIn(), { expectId: 'removed-meanwhile' }), e => e.code === 'identity');
  assert.deepEqual(plan(), before);
});

test('without the plan permission the account is kept but asks for consent', () => {
  const a = saveSignIn(vault, signedIn({ tokens: tokens(1, { scopes: ['openid'] }) })); assert.equal(a.planEnabled, false); assert.equal(a.state, 'consent');
});

test('renewed tokens replace all the old ones in one write', () => {
  const a = saveSignIn(vault, signedIn()); let writes = 0; const write = vault.write; vault.write = function (d) { writes++; return write.call(this, d); };
  saveTokens(vault, a.id, tokens(2, { scopes: ['openid'] })); assert.equal(writes, 1);
  const b = plan().accounts[0]; assert.deepEqual([b.accessToken, b.refreshToken, b.idToken, b.expiresAt, b.planEnabled, b.state], ['fake-access-2', 'fake-refresh-2', 'fake-id-2', 2000, false, 'consent']);
  saveTokens(vault, a.id, tokens(3, { idToken: '', scopes: null })); const c = plan().accounts[0];
  assert.equal(c.idToken, 'fake-id-2', 'none sent back, so the last one stays'); assert.deepEqual(c.scopes, ['openid'], 'not repeated means unchanged');
});

test('signing out drops the tokens and keeps who it was', () => {
  const a = saveSignIn(vault, signedIn()); clearTokens(vault, a.id); const b = plan().accounts[0];
  assert.deepEqual([b.accessToken, b.refreshToken, b.idToken, b.expiresAt, b.state], ['', '', '', 0, 'out']); assert.deepEqual([b.email, b.subject, b.clientId], ['a@example.com', 'user-1', 'oaiapp_1']);
  saveSignIn(vault, signedIn()); clearTokens(vault, a.id, 'signin'); const c = plan().accounts[0];
  assert.equal(c.state, 'signin'); assert.equal(c.refreshToken, ''); assert.equal(c.idToken, 'fake-id-1', 'a sign-in OpenAI ended can be renewed with one step');
});

test('the page gets names and states only', () => {
  const a = saveSignIn(vault, signedIn()); saveSignIn(vault, signedIn({ clientId: 'oaiapp_2' })); saveSignIn(vault, signedIn({ clientId: 'oaiapp_3', email: '' }));
  const list = publicAccounts(vault);
  assert.deepEqual(list[0], { id: a.id, label: 'a@example.com', email: 'a@example.com', active: false, planEnabled: true, state: 'connected', welcomed: false });
  assert.deepEqual(list.map(x => x.label), ['a@example.com', 'a@example.com (2)', 'ChatGPT account']); assert.equal(list[2].active, true);
  assert.doesNotMatch(JSON.stringify(list), SECRETS);
});

test('a backup never holds a ChatGPT sign-in', () => {
  hostId(vault); saveSignIn(vault, signedIn()); const blob = encryptBackup(vault.read(), PASS), data = decryptBackup(blob, PASS);
  assert.equal(data.chatgptPlan, undefined); assert.doesNotMatch(JSON.stringify(data), SECRETS); assert.equal(plan().accounts.length, 1, 'the vault itself is untouched');
});

test('restoring keeps this computer\'s accounts and ignores any in the file', () => {
  const blob = encryptBackup(vault.read(), PASS); saveSignIn(vault, signedIn()); hostId(vault); const mine = plan();
  for (const mode of ['merge', 'replace']) { restoreBackup(vault, blob, PASS, { mode }); assert.deepEqual(plan(), mine, mode); }
  // A file made elsewhere could carry the field anyway, so it is made here the way another program would.
  const smuggled = { ...vault.read(), toJSON() { const { toJSON, chatgptPlan, ...d } = this; return { ...d, chatgptPlan: { hostId: 'x', activeId: 'evil', accounts: [{ id: 'evil' }] } }; } };
  const evil = encryptBackup(smuggled, PASS); assert.equal(decryptBackup(evil, PASS).chatgptPlan.activeId, 'evil');
  for (const mode of ['merge', 'replace']) { restoreBackup(vault, evil, PASS, { mode }); assert.deepEqual(plan(), mine, mode); }
  tempHome(); vault = new Vault().init(); restoreBackup(vault, evil, PASS, { mode: 'recover' }); assert.deepEqual(plan(), { hostId: '', activeId: '', accounts: [] });
});

test('Remove all takes the accounts and keeps the computer ID', () => {
  const id = hostId(vault); saveSignIn(vault, signedIn()); removeAllData(vault, { confirm: CONFIRM_PHRASE, keepSafetyCopy: false });
  assert.deepEqual(plan(), { hostId: id, activeId: '', accounts: [] });
});

test('only an account with no sign-in left can be taken off the list', () => {
  const a = saveSignIn(vault, signedIn()); assert.throws(() => removeAccount(vault, a.id), /Sign out first/); assert.equal(plan().accounts.length, 1);
  clearTokens(vault, a.id); removeAccount(vault, a.id); assert.deepEqual([plan().accounts, plan().activeId], [[], '']);
  assert.throws(() => removeAccount(vault, a.id), /not found/);
});
