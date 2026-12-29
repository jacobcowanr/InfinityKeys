// Opens the same screens in English, French and Spanish. A sentence that reads the same in English and in another
// language was never translated. FAKE data, temp INFINITYKEYS_HOME, file keystore, hidden window. Run: npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');
let app, page, home, userData;

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19353', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });   // the first page load must be over before using it
  await page.evaluate(() => window.ik.call('auth:passcode', 'default-pass-1'));
  await page.click('#lockVeil [data-act="unlock"]');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

const pause = ms => new Promise(r => setTimeout(r, ms));
const view = v => page.evaluate(x => document.querySelector(`[data-view="${x}"]`).click(), v);
const goto = g => page.evaluate(x => { const b = document.createElement('button'); b.dataset.goto = x; document.querySelector('#main').append(b); b.click(); }, g);
const act = async (v, a) => { await view(v); await pause(300); await page.evaluate(x => { const b = document.createElement('button'); b.dataset.act = x; document.querySelector('#main').append(b); b.click(); b.remove(); }, a); };
const SCREENS = {
  ...Object.fromEntries(['home', 'agents', 'vault', 'universal', 'agentkeys', 'leaks', 'activity', 'team', 'settings'].map(v => [v, () => view(v)])),
  ...Object.fromEntries(['diagnostics', 'spend', 'audit', 'monitor', 'localmodels', 'providers'].map(g => [`goto ${g}`, () => goto(g)])),
  ...Object.fromEntries([0, 1, 2].map(i => [`agents tab ${i + 1}`, async () => { await view('agents'); await pause(300); await page.evaluate(n => document.querySelectorAll('main [role=tab]:not([data-goto])')[n]?.click(), i); }])),
  ...Object.fromEntries(['import', 'paste', 'cloudAdd', 'oauthAdd', 'add'].map(a => [`dialog ${a}`, () => act('vault', a)]))
};
// Every sentence on the page. Code, commands and the seed's own names and notes are the same in every language.
const sentences = () => page.evaluate(() => {
  document.querySelectorAll('details').forEach(d => { d.open = true; });
  const out = new Set(), box = document.querySelector('dialog[open]') || document.body;
  for (const e of box.querySelectorAll('*')) {
    if (e.closest('script, style, pre, code, .mono, .codebox, .notes-snip, .vd-notes, .purpose-line, .brand-credit') || !(e.tagName === 'OPTION' ? e.closest('select') : e)?.getClientRects().length) continue;
    for (const n of e.childNodes) if (n.nodeType === 3) out.add(n.nodeValue.trim().replace(/\s+/g, ' '));
    for (const a of ['title', 'aria-label', 'placeholder']) if (e.hasAttribute(a) && !e.closest('[class*="notes"]')) out.add(e.getAttribute(a).trim());
  }
  return [...out];
});
// Names, addresses and a two-letter logo, the same in every language.
const NAMES = new Set(['Free.ai', 'openrouter/free', 'https://provider.example/api-keys', 'To']);
const ENGLISH = /\b(the|and|your|with|this|that|is|are|not|keys?|of|for|to|from|requests?|used|saved|days?|ago|open|add|copy|edit|delete|last|never|when|only|any|each|found|bundled|free|daily|monthly|shared|page|signed|installed|choose|enter|here|none|yet|paid|needs?|check|checking|loading|expire[sd]?|supported)\b/i;
async function read(locale) {
  await view('settings');
  await page.waitForSelector('#desktopLanguage', { state: 'attached' });
  await page.selectOption('#desktopLanguage', locale);
  await view('home');
  const seen = {};
  for (const [name, open] of Object.entries(SCREENS)) {
    await open(); await pause(450);
    seen[name] = await sentences();
    assert.ok(seen[name].length > 5, `${name} is empty`);
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close('cancel')));
  }
  return seen;
}

test('no screen keeps an English sentence in French or Spanish', async () => {
  const en = await read('en'), all = new Set(Object.values(en).flat()), left = [];
  for (const locale of ['fr-CA', 'es']) for (const [name, texts] of Object.entries(await read(locale)))
    for (const t of texts) if (all.has(t) && ENGLISH.test(t) && !NAMES.has(t)) left.push(`${locale} ${name}: ${t.slice(0, 140)}`);
  assert.deepEqual([...new Set(left)], []);
});
