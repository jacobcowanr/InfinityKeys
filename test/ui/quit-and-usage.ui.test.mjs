// A damaged usage file is reported on the Usage page, and quitting takes a copied key off the clipboard.
// FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, hidden window, stand-in clipboard. Run: npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

const PORT = 19655, PASS = 'default-pass-1';
let app, page, home, userData, usage;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a), [channel, args]);

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-')); userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: String(PORT), INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1', INFINITYKEYS_USER_DATA: userData };
  delete env.INFINITYKEYS_PROFILE;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  usage = execFileSync('node', ['--input-type=module', '-e', `process.stdout.write((await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/core/paths.js')).href)})).usageFile())`], { env, encoding: 'utf8' });
  for (const f of fs.readdirSync(path.dirname(usage))) if (/^usage\./.test(f)) fs.rmSync(path.join(path.dirname(usage), f));
  fs.writeFileSync(usage, '{"days":{"2030-01-01":{"total"');
  app = await _electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  await app.evaluate(({ systemPreferences, clipboard }, file) => {
    systemPreferences.canPromptTouchID = () => false; systemPreferences.promptTouchID = async () => { throw new Error('no Touch ID in tests'); };
    // The real clipboard belongs to whoever is using this computer.
    const fs = process.getBuiltinModule('fs'); let held = ''; const keep = t => { held = t; fs.writeFileSync(file, t); };
    clipboard.readText = async () => held; clipboard.writeText = async t => keep(t); clipboard.clear = () => keep('');
  }, path.join(userData, 'clipboard.txt'));
  page = await app.firstWindow(); page.setDefaultTimeout(8000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
  await ik('auth:passcode', PASS); await page.click('#lockVeil [data-act="unlock"]'); await page.waitForSelector('#lockVeil', { state: 'detached' });
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

test('the Usage page says the usage file was damaged, where it is kept, and what to check', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('ui:view', 'spend'));
  const text = await page.locator('#usageRepaired').innerText();
  const kept = fs.readdirSync(path.dirname(usage)).find(f => f.startsWith('usage.damaged-'));
  assert.ok(kept); assert.ok(text.includes(kept), text); assert.match(text, /there was no copy.*check your caps and budgets/s);
});

test('a copied key is gone from the clipboard once the app has quit', async () => {
  const held = () => fs.readFileSync(path.join(userData, 'clipboard.txt'), 'utf8');
  await ik('universal:copy', 1); assert.match(held(), /^ik-/);
  const gone = new Promise(r => app.process().once('exit', r)); const t = Date.now();
  await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); });
  await Promise.race([gone, new Promise((_, no) => setTimeout(() => no(new Error('the app did not quit')), 10_000).unref())]);
  assert.equal(held(), ''); assert.ok(Date.now() - t < 6000, `${Date.now() - t} ms`);
});
