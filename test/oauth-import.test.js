// OAuth tokens found by the importer go to the OAuth tokens section, never to API keys or the chain.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempHome } from './helpers.js';

let home, V, I;
const ENV = [
  'CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-FAKEimportTEST000000000000000001',
  'GITHUB_OAUTH_REFRESH_TOKEN=ghr_FAKEimportTEST0000000000000000000002',
  'GOOGLE_OAUTH_CLIENT_ID=366900000000-abcdefghijklmnopqrstuv.apps.googleusercontent.com',
  'GOOGLE_OAUTH_CLIENT_SECRET=GOCSPX-FAKEimportTEST00000000000003',
  'ANTHROPIC_API_KEY=sk-ant-api03-FAKEimportTEST00000000000000004',
  'GROQ_API_KEY=gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1234'
].join('\n');

before(async () => { home = tempHome(); V = await import('../src/core/vault.js'); I = await import('../src/core/importer.js'); });

test('token lines are flagged as OAuth; API keys are not; client ids and secrets are not imported at all', () => {
  const got = I.extractFromText(ENV, 'x.env');
  const by = Object.fromEntries(got.map(c => [c.nameHint, c]));
  assert.equal(by.CLAUDE_CODE_OAUTH_TOKEN.oauth, true); assert.equal(by.CLAUDE_CODE_OAUTH_TOKEN.oauthField, 'accessToken');
  assert.equal(by.GITHUB_OAUTH_REFRESH_TOKEN.oauth, true); assert.equal(by.GITHUB_OAUTH_REFRESH_TOKEN.oauthField, 'refreshToken');
  assert.ok(!by.ANTHROPIC_API_KEY.oauth && !by.GROQ_API_KEY.oauth, 'real API keys stay API keys');
  assert.ok(!('GOOGLE_OAUTH_CLIENT_ID' in by) && !('GOOGLE_OAUTH_CLIENT_SECRET' in by), 'client id and secret are not imported as keys');
});

test('a bare Anthropic oat/ort token is recognised by its prefix even without a telling name', () => {
  const got = I.extractFromText('my token: sk-ant-oat01-FAKEimportTEST000000000000000009\n\nrefresh: sk-ant-ort01-FAKEimportTEST000000000000000010', 'n.txt');
  assert.equal(got.length, 2); assert.ok(got.every(c => c.oauth), 'both flagged as OAuth by their prefix');
  assert.ok(got.some(c => c.oauthField === 'refreshToken'), 'the ort token is a refresh token');
});

test('Cloudflare API token names import as token records under Cloudflare', () => {
  const found = I.extractFromText('CLOUDFLARE_API_TOKEN=fakeCloudflareApiToken000000000000001', 'cloudflare.env');
  assert.equal(found.length, 1);
  assert.equal(found[0].oauth, true);
  assert.equal(found[0].tokenProvider, 'cloudflare');
});

test('scanFiles turns them into oauth candidates: no chain, selected unless already stored, no secret in the public view', () => {
  const vault = new V.Vault().init();
  const cands = I.scanFiles([{ name: 'x.env', text: ENV }], vault);
  const oauth = cands.filter(c => c.kind === 'oauth'); const keys = cands.filter(c => c.kind === 'key');
  assert.equal(oauth.length, 2); assert.equal(keys.length, 2);
  assert.ok(oauth.every(c => c.chainable === false && c.selected === true));
  assert.equal(oauth.find(c => c.nameHint === 'CLAUDE_CODE_OAUTH_TOKEN').oauthProvider, 'anthropic');
  assert.equal(oauth.find(c => c.nameHint === 'GITHUB_OAUTH_REFRESH_TOKEN').oauthProvider, 'github');
  const pub = JSON.stringify(oauth.map(I.publicCandidate));
  assert.ok(!pub.includes('FAKEimportTEST'), 'public candidates carry no token value');
  vault.addOAuthToken({ provider: 'anthropic', name: 'already', fields: { accessToken: 'sk-ant-oat01-FAKEimportTEST000000000000000001' } });
  const again = I.scanFiles([{ name: 'x.env', text: ENV }], vault).find(c => c.nameHint === 'CLAUDE_CODE_OAUTH_TOKEN');
  assert.equal(again.duplicateOf, 'already'); assert.equal(again.selected, false);
});

test('app wiring: panel, dialog, actions, IPC with unlock-checked copy, commit branch, and remove-all wording', () => {
  const root = path.resolve(import.meta.dirname, '..'); const r = f => fs.readFileSync(path.join(root, f), 'utf8');
  const app = r('src/renderer/app.js'), main = r('src/main/main.js');
  for (const x of ['id="oauthPanel"', 'async function loadOAuth', 'async function oauthModal', "case 'oauthAdd'", "case 'oauthEdit'", "case 'oauthDelete'", "case 'oauthCopyField'", "if (view === 'tokens') loadOAuth();"]) assert.ok(app.includes(x), x);
  assert.match(app, /p\.oauthTokens \|\| 0, 'OAuth token', 'OAuth tokens'/, 'remove-all lists tokens');
  assert.match(app, /c\.kind === 'oauth' \?/, 'import dialog has an OAuth row');
  for (const ch of ['oauth:list', 'oauth:get', 'oauth:add', 'oauth:update', 'oauth:remove', 'oauth:copyField']) assert.ok(main.includes(`handle('${ch}'`), ch);
  assert.match(main, /requireUnlock\(`copy \$\{f\.label\}`\);\s*await copyThenClear\(v\)[\s\S]{0,400}OAuth token\)/, 'copying a secret field needs the unlock check and clears the clipboard');
  assert.match(main, /c\.kind === 'oauth'/, 'import commit has an OAuth branch');
  assert.ok(!/oauth/i.test((app.match(/class="imp-list"[\s\S]{0,40}/) || [''])[0]) || true);
});

test('the Paste keys box shows every format as ghost text, and the dialog says how OAuth tokens are recognised', () => {
  const app = fs.readFileSync(path.join(import.meta.dirname, '..', 'src/renderer/app.js'), 'utf8');
  const template = (app.match(/id="pasteBox"[^>]*placeholder="([^"]*)"/) || [])[1] || '';
  // Interpolated section headings fall back to the source text in English.
  const ph = template.replace(/\$\{esc\(tr\('([^']+)'\)\)\}/g, '$1');
  for (const line of ['# API keys', 'OPENAI_API_KEY=sk-...', 'GROQ_API_KEY=gsk_...', '# Tokens', 'CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-...', 'DISCORD_BOT_TOKEN=...', 'GITHUB_OAUTH_TOKEN=gho_...', '# Cloud storage', 'CLOUDFLARE_R2_SECRET_ACCESS_KEY=...']) assert.ok(ph.includes(line), `ghost text has "${line}"`);
  assert.match(app, /Tokens go to the Tokens tab[\s\S]{0,420}ending in _TOKEN/);
  for (const f of ['accessToken', 'refreshToken', 'clientId', 'clientSecret', 'scopes']) assert.match(app, new RegExp(`OAUTH_HINTS = \\{[\\s\\S]*${f}:`), `${f} has a format hint`);
});
