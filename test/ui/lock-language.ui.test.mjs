// The language selector on the lock screen: usable before the vault opens, and never at the cost of what was typed.
// FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, hidden window. Run: npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electronPath = createRequire(import.meta.url)('electron');

// Dummy passphrases for the two throwaway profiles.
const PASS = 'fixture default words';
const WORK_PASS = 'fixture work words';
const PARTIAL = 'fixture defau';
const TEXT = {
  en: { title: 'Vault passphrase', button: 'Unlock vault', placeholder: 'Passphrase', label: 'Language', body: /vault key is encrypted/, locked: 'InfinityKeys is locked', passcode: 'Unlock with passcode', settings: 'Settings' },
  es: { title: 'Frase de contraseña de la bóveda', button: 'Desbloquear bóveda', placeholder: 'Frase de contraseña', label: 'Idioma', body: /bóveda/, settings: 'Configuración' },
  'fr-CA': { label: 'Langue', body: /coffre/, settings: 'Paramètres' },
};

let app, page, home, userData, env, workId;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a), [channel, args]);
// page.waitForFunction needs eval as soon as it has to wait, and the app's CSP rightly refuses that.
const until = async (fn, arg) => { for (let i = 0; i < 150; i++) { if (await page.evaluate(fn, arg)) return; await page.waitForTimeout(40); } assert.fail(`never true: ${fn}`); };
async function launch() {
  app = await _electron.launch({ executablePath: electronPath, args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
}
const size = async (w, h) => {
  await app.evaluate(({ BrowserWindow }, [w, h]) => { const x = BrowserWindow.getAllWindows()[0]; x.setMinimumSize(300, 200); x.setContentSize(w, h); }, [w, h]);
  await until(([w, h]) => innerWidth === w && innerHeight === h, [w, h]);
};
const shot = async name => { if (process.env.IK_SHOT_DIR) await page.screenshot({ path: path.join(process.env.IK_SHOT_DIR, `${name}.png`) }); };
/** Everything a person or a screen reader gets from the passphrase page. */
const screen = () => page.evaluate(() => {
  const pass = document.querySelector('#vaultPass'), lang = document.querySelector('#lockLanguage');
  return { title: document.querySelector('#lockTitle').textContent, body: document.querySelector('#lockVeil p').textContent, button: document.querySelector('[data-act="vaultUnlock"]').textContent.trim(),
    placeholder: pass.placeholder, passLabel: pass.getAttribute('aria-label'), langLabel: lang.getAttribute('aria-label'), value: lang.value, html: document.documentElement.lang, saved: localStorage.getItem('infinitykeys.desktop-language') };
});

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19331', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE;
  workId = JSON.parse(execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, encoding: 'utf8' }).trim().split('\n').at(-1)).workId;
  const cryptoUrl = JSON.stringify(pathToFileURL(path.join(root, 'src/core/crypto.js')).href);
  for (const [profile, pass] of [[null, PASS], [workId, WORK_PASS]])
    execFileSync('node', ['--input-type=module', '-e', `const C = await import(${cryptoUrl}); C.enablePassphrase(${JSON.stringify(pass)});`], { env: { ...env, ...(profile ? { INFINITYKEYS_PROFILE: profile } : {}) } });
  await launch();
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

test('the passphrase page offers the three languages before the vault opens', async () => {
  assert.equal((await ik('state:get')).sealed, true);
  assert.deepEqual(await page.locator('#lockLanguage option').evaluateAll(o => o.map(x => [x.value, x.textContent, x.lang])),
    [['en', 'English', 'en'], ['es', 'Español', 'es'], ['fr-CA', 'Français (Canada)', 'fr-CA']]);
  assert.equal(await page.inputValue('#lockLanguage'), 'en');
  await page.getByRole('combobox', { name: 'Language', exact: true }).waitFor();
});

test('choosing a language translates the page at once and keeps the typed passphrase, cursor and lock', async () => {
  await page.fill('#vaultPass', PARTIAL);
  await page.evaluate(() => { const i = document.querySelector('#vaultPass'); i.setSelectionRange(3, 7); window.ikSameField = i; });
  for (const code of ['es', 'fr-CA', 'en']) {
    await page.selectOption('#lockLanguage', code);
    const s = await screen(), t = TEXT[code];
    for (const k of ['title', 'button', 'placeholder']) if (t[k]) assert.equal(s[k], t[k], `${k} in ${code}`);
    assert.match(s.body, t.body);
    assert.equal(s.passLabel, s.title);
    assert.equal(s.langLabel, t.label);
    assert.deepEqual([s.value, s.html, s.saved], [code, code, code]);
    assert.equal(await page.inputValue('#vaultPass'), PARTIAL);
    assert.deepEqual(await page.evaluate(() => { const i = document.querySelector('#vaultPass'); return [i === window.ikSameField, i.type, i.selectionStart, i.selectionEnd]; }), [true, 'password', 3, 7]);
    assert.equal(await page.evaluate(p => document.documentElement.outerHTML.includes(p), PARTIAL), false, 'never copied into the markup');
    assert.equal(await page.evaluate(() => document.querySelector('.app').inert), true);
    const st = await ik('state:get');
    assert.equal(st.sealed, true);
    assert.ok(!st.gateway?.running, 'the gateway stays off');
  }
});

test('the selector works from the keyboard and keeps focus through a background refresh', async () => {
  await page.focus('#vaultPass');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'vaultUnlock');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'lockLanguage');
  await page.keyboard.press('f');   // type-ahead: changes the value without the native menu
  await until(() => document.documentElement.lang === 'fr-CA');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'lockLanguage');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }));
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'lockLanguage');
  assert.equal(await page.inputValue('#lockLanguage'), 'fr-CA');
  assert.equal(await page.inputValue('#vaultPass'), PARTIAL);
  await page.selectOption('#lockLanguage', 'en');
});

test('it sits at the bottom left of the window and never covers the card', async () => {
  const boxes = () => page.evaluate(() => {
    const r = e => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; };
    const veil = document.querySelector('#lockVeil');
    veil.scrollTop = veil.scrollHeight;
    return { card: r(veil.querySelector(':scope > div')), lang: r(document.querySelector('#lockLanguage')), overflow: veil.scrollWidth - veil.clientWidth, w: innerWidth, h: innerHeight };
  });
  try {
    for (const [w, h] of [[1280, 860], [400, 600], [400, 300], [1280, 300]]) {
      await size(w, h);
      for (const code of ['en', 'es', 'fr-CA']) {
        await page.selectOption('#lockLanguage', code);
        const b = await boxes(), at = `${code} at ${w}x${h}`;
        assert.ok(b.lang.top >= b.card.bottom + 8 || b.lang.right <= b.card.left, `${at}: no overlap ${JSON.stringify(b)}`);
        assert.ok(b.lang.left >= 8 && b.lang.left <= 24, `${at}: left edge ${b.lang.left}`);
        assert.ok(b.h - b.lang.bottom >= 8 && b.h - b.lang.bottom <= 24, `${at}: bottom edge ${b.h - b.lang.bottom}`);
        assert.ok(b.overflow <= 0, `${at}: no sideways scroll`);
        assert.ok(b.lang.bottom - b.lang.top <= 44 && b.lang.right - b.lang.left <= 220, `${at}: compact`);
        if (h > 500) assert.ok(Math.abs((b.card.top + b.card.bottom) / 2 - h / 2) <= (h > 800 ? 2 : 40), `${at}: the card stays centered`);
        await page.evaluate(() => { document.querySelector('#lockVeil').scrollTop = 0; });
        assert.ok(await page.evaluate(() => document.querySelector('#lockVeil > div').getBoundingClientRect().top >= 0), `${at}: the top of the card is reachable`);
        await shot(`lock-${code}-${w}x${h}`);
      }
    }
  } finally { await size(1280, 860); await page.selectOption('#lockLanguage', 'en'); }
});

test('in a narrow window the logo is still drawn and a wrong passphrase is explained in the chosen language, clear of the selector', async () => {
  try {
    await size(400, 600);
    assert.ok(await page.evaluate(() => { const id = document.querySelector('#lockVeil .ik-mark g').getAttribute('stroke').slice(5, -1); return document.getElementById(id).closest('svg').getClientRects().length > 0; }), 'the logo gradient is not inside something hidden');
    for (const [code, text] of [['es', 'La frase de contraseña no es correcta'], ['fr-CA', 'La phrase de passe est incorrecte']]) {
      await page.selectOption('#lockLanguage', code);
      await page.fill('#vaultPass', 'fixture wrong words');
      await page.press('#vaultPass', 'Enter');
      await page.locator('#toast.show', { hasText: text }).waitFor();
      await page.waitForTimeout(250);
      const [toast, lang] = await page.evaluate(() => ['#toast', '#lockLanguage'].map(q => { const b = document.querySelector(q).getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; }));
      assert.ok(toast.bottom <= lang.top || toast.top >= lang.bottom, `${code}: the message covers the selector`);
      await shot(`lock-wrong-${code}-400x600`);
    }
  } finally { await size(1280, 860); await page.selectOption('#lockLanguage', 'en'); }
});

test('switching profiles keeps the language and drops the partial passphrase', async () => {
  await page.selectOption('#lockLanguage', 'es');
  await page.fill('#vaultPass', PARTIAL);
  const first = (await ik('state:get')).profile.id;
  await page.selectOption('#lockProfileSel', workId);
  await until(id => document.querySelector('#lockVeil')?.dataset.profile === id, workId);
  assert.equal(await page.inputValue('#vaultPass'), '');
  assert.equal(await page.inputValue('#lockLanguage'), 'es');
  assert.equal((await screen()).title, TEXT.es.title);
  await page.selectOption('#lockProfileSel', first);
  await until(id => document.querySelector('#lockVeil')?.dataset.profile === id, first);
  assert.equal(await page.inputValue('#vaultPass'), '');
});

test('a wrong passphrase is refused, the right one opens the vault, and Settings shows the same language', async () => {
  await page.fill('#vaultPass', 'fixture wrong words');
  await page.press('#vaultPass', 'Enter');
  await until(() => document.querySelector('#vaultPass')?.value === '');
  assert.equal((await ik('state:get')).sealed, true);
  await page.fill('#vaultPass', PASS);
  await page.press('#vaultPass', 'Enter');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.querySelector('.app').inert), false);
  await page.click('button[data-view="settings"]');
  await page.getByRole('heading', { name: 'Configuración', exact: true }).waitFor();
  assert.equal(await page.inputValue('#desktopLanguage'), 'es');
});

test('the ordinary lock screen follows Settings, translates in place, and the app opens in that language', async () => {
  await page.selectOption('#desktopLanguage', 'en');
  await ik('lock:now');
  await page.waitForSelector('#lockLanguage');
  assert.equal(await page.inputValue('#lockLanguage'), 'en');
  const text = () => page.evaluate(() => ({ title: document.querySelector('#lockTitle').textContent, body: document.querySelector('#lockVeil p').textContent, button: document.querySelector('#lockVeil [data-act="unlock"]').textContent }));
  const seen = [await text()];
  assert.equal(seen[0].title, TEXT.en.locked);
  for (const code of ['es', 'fr-CA']) { await page.selectOption('#lockLanguage', code); seen.push(await text()); await shot(`ordinary-lock-${code}`); }
  for (const k of ['title', 'body', 'button']) assert.equal(new Set(seen.map(s => s[k])).size, 3, `${k} is different in each language: ${JSON.stringify(seen.map(s => s[k]))}`);
  await ik('auth:passcode', 'default-pass-1');
  await ik('lock:unlock');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }));
  await page.waitForSelector('#lockVeil', { state: 'detached' });
  await page.getByRole('heading', { name: 'Paramètres', exact: true }).waitFor();
  assert.equal(await page.inputValue('#desktopLanguage'), 'fr-CA');
});

test('the choice is still there after a restart, before unlocking', async () => {
  await app.close();
  await launch();
  const s = await screen();
  assert.deepEqual([s.value, s.html, s.langLabel], ['fr-CA', 'fr-CA', TEXT['fr-CA'].label]);
  assert.match(s.body, TEXT['fr-CA'].body);
  assert.equal(await page.inputValue('#vaultPass'), '');
});

test('the Windows recovery screen has the same selector', async () => {
  const st = await ik('state:get');
  // Only the answer is replaced: this screen needs a real Windows key failure otherwise.
  await app.evaluate(({ ipcMain, BrowserWindow }, d) => { ipcMain.removeHandler('state:get'); ipcMain.handle('state:get', () => ({ ok: true, data: d })); BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }); }, { ...st, dpapiRecovery: true });
  await until(() => !document.querySelector('#vaultPass'));
  for (const [code, title] of [['en', 'Windows vault recovery required'], ['es', 'Se requiere recuperar la bóveda de Windows'], ['fr-CA', 'Récupération du coffre-fort Windows requise']]) {
    await page.selectOption('#lockLanguage', code);
    assert.equal(await page.textContent('#lockTitle'), title);
  }
  await size(400, 600);
  const [card, lang] = await page.evaluate(() => ['#lockVeil > div', '#lockLanguage'].map(q => { const b = document.querySelector(q).getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; }));
  assert.ok(lang.top >= card.bottom + 8, 'the selector stays below the recovery text');
  await shot('recovery-fr-CA-400x600');
});
