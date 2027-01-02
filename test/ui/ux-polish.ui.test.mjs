// Usability of every main screen: readable menus, steady layout, text and button sizes, a short Add key form, and the Settings index.
// FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, hidden window. Run: npm run test:ui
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
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ux-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ux-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19621', INFINITYKEYS_GATEWAY_PORT: '19621', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
  await page.evaluate(() => window.ik.call('auth:passcode', 'default-pass-1'));
  await page.click('#lockVeil [data-act="unlock"]');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
  await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'steel', effects: true })));
  await page.setViewportSize({ width: 1280, height: 860 });
});
after(async () => {
  try { await app?.close(); } catch {}
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

// Every page with its own heading: the sidebar entries, then the tabs inside Security and Activity.
const PAGES = ['home', 'vault', 'agents', 'universal', 'agentkeys', 'leaks', 'team', 'settings', '#diagnostics', '#spend', '#audit', '#monitor', '#providers', '#tokens'];
const open = async (p) => {
  await page.evaluate(x => {
    if (x[0] !== '#') return document.querySelector(`.sidebar [data-view="${x}"]`).click();
    const b = document.createElement('button'); b.dataset.goto = x.slice(1); document.querySelector('#main').append(b); b.click();
  }, p);
  await page.waitForSelector('#main h1');
  await page.waitForTimeout(150);
};
const lang = async (id) => { await open('settings'); await page.selectOption('#desktopLanguage', id); await page.waitForTimeout(150); };

test('a menu on the steel header can be read', async () => {
  await open('#spend');
  const { ratio } = await page.locator('#spendPeriod').evaluate(el => {
    const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = c => { const [r, g, b] = rgb(c).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const s = getComputedStyle(el), a = lum(s.color), b = lum(s.backgroundColor);
    return { ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
  });
  assert.ok(ratio >= 4.5, `contrast is ${ratio.toFixed(2)}:1`);
});

test('the red line under the header meets the one under the logo on every page', async () => {
  for (const id of ['en', 'fr-CA']) {
    await lang(id);
    const off = [];
    for (const p of PAGES) {
      await open(p);
      const d = await page.evaluate(() => Math.round(document.querySelector('#main .head:has(h1)').getBoundingClientRect().bottom - document.querySelector('.brand').getBoundingClientRect().bottom));
      if (Math.abs(d) > 1) off.push(`${p}: ${d}px`);
    }
    await lang('en');
    assert.deepEqual(off, [], id);
  }
});

test('page titles start at the same left edge in a narrow window', async () => {
  await page.setViewportSize({ width: 900, height: 760 });
  const lefts = {};
  for (const p of PAGES) { await open(p); lefts[p] = await page.locator('#main h1').evaluate(h => Math.round(h.getBoundingClientRect().left)); }
  await page.setViewportSize({ width: 1280, height: 860 });
  assert.equal(new Set(Object.values(lefts)).size, 1, JSON.stringify(lefts));
});

test('the sidebar does not move when another page opens', async () => {
  const tops = () => page.evaluate(() => [...document.querySelectorAll('#nav button')].map(b => Math.round(b.getBoundingClientRect().top)));
  await open('home');
  const first = await tops();
  for (const v of ['vault', 'leaks', 'team']) { await open(v); assert.deepEqual(await tops(), first, v); }
});

test('text is at least 12px and controls are at least 24px on every page', async () => {
  const bad = new Set();
  for (const p of PAGES) {
    await open(p);
    for (const x of await page.evaluate(() => {
      const out = [];
      for (const el of document.querySelectorAll('.sidebar *, #main *')) {
        if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('.sr-only, .client-mark')) continue;
        const r = el.getBoundingClientRect(), name = `${el.tagName.toLowerCase()}.${el.className}`;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size > 0 && size < 12 && [...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim())) out.push(`${name} ${size}px`);
        if (el.matches('button, summary, select, input:not([type=checkbox], [type=radio])') && r.width && r.height && (r.height < 23.5 || r.width < 23.5)) out.push(`${name} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    })) bad.add(`${p}: ${x}`);
  }
  assert.deepEqual([...bad], []);
});

test('table columns and totals line up on the left with their headings', async () => {
  await open('vault');
  const x = await page.evaluate(() => {
    const at = s => Math.round(document.querySelector(s).getBoundingClientRect().left);
    return { head: at('.vcolumns > :nth-child(3)'), badge: at('.vrow .badge') };
  });
  assert.ok(Math.abs(x.head - x.badge) <= 2, JSON.stringify(x));
  for (const [p, box] of [['#spend', '.cards-spend'], ['#diagnostics', '.workspace-stats']]) {
    await open(p); await page.waitForSelector(`${box} .stat`);
    assert.equal(await page.locator(`${box} .stat`).first().evaluate(e => getComputedStyle(e).textAlign), 'start', p);
  }
});

test('moving to a page does not draw a focus ring around the whole page', async () => {
  await open('home');
  await page.locator('#main [data-goto="vault"], #main [data-goto="universal"]').first().focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const s = await page.evaluate(() => ({ on: document.activeElement.id, ring: getComputedStyle(document.querySelector('#main')).outlineStyle }));
  assert.deepEqual(s, { on: 'main', ring: 'none' });
});

test('a button that opens another page starts that page at its top', async () => {
  await page.setViewportSize({ width: 1000, height: 560 });
  await open('home');
  await page.evaluate(() => { document.querySelector('#main').scrollTop = 200; document.querySelector('#main [data-goto="universal"]').click(); });
  await page.waitForTimeout(150);
  const top = await page.evaluate(() => document.querySelector('#main').scrollTop);
  await page.setViewportSize({ width: 1280, height: 860 });
  assert.equal(top, 0);
});

test('everything that opens and closes shows an arrow', async () => {
  const plain = new Set();
  for (const p of PAGES) {
    await open(p); await page.waitForTimeout(200);
    for (const x of await page.evaluate(() => [...document.querySelectorAll('#main summary')].filter(s => s.checkVisibility() && !s.closest('.row-more') && !s.querySelector('svg') && getComputedStyle(s, '::before').borderRightStyle !== 'solid').map(s => s.textContent.trim().slice(0, 40)))) plain.add(`${p}: ${x}`);
  }
  assert.deepEqual([...plain], []);
});

test('Search shows its name and shortcut in a wide window', async () => {
  const text = await page.locator('#navPalBtn').innerText();
  assert.match(text, /Search/);
  assert.match(text, /K/);
  await page.setViewportSize({ width: 900, height: 760 });
  const box = await page.locator('#navPalBtn').boundingBox();
  await page.setViewportSize({ width: 1280, height: 860 });
  assert.ok(box.width <= 40, 'an icon only in the narrow sidebar');
});

test('Settings marks the section you are reading', async () => {
  await open('settings');
  const current = () => page.evaluate(() => [...document.querySelectorAll('.settings-index [aria-current="true"]')].map(b => b.dataset.target));
  assert.deepEqual(await current(), ['languagePanel']);
  await page.click('.settings-index [data-target="securityPanel"]');
  await page.waitForTimeout(200);
  assert.deepEqual(await current(), ['securityPanel']);
  await page.evaluate(() => { const m = document.querySelector('#main'); m.scrollTop = m.scrollHeight; });
  await page.waitForTimeout(200);
  assert.deepEqual(await current(), ['dangerPanel'], 'the last section at the very bottom');
});

test('Add key asks for the essentials first and keeps the rest one click away', async () => {
  await open('vault');
  await page.click('.head-actions [data-act="add"]');
  for (const id of ['fSecret', 'fProvider', 'fName']) assert.equal(await page.isVisible('#' + id), true, id);
  for (const id of ['fCategory', 'fTags', 'fNotes', 'fUncensored']) assert.equal(await page.isVisible('#' + id), false, id);
  const cut = await page.locator('#fSecret').evaluate(el => {
    const c = document.createElement('canvas').getContext('2d'), s = getComputedStyle(el);
    c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return c.measureText(el.placeholder).width > el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
  });
  assert.equal(cut, false, 'the hint in the key field is not cut off');
  await page.click('#fMore > summary');
  assert.equal(await page.isVisible('#fTags'), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#modal[open]', { state: 'detached' }).catch(() => {});
  await page.click('.vrow-open');
  await page.click('#vaultDetail [data-act="edit"]');
  assert.equal(await page.isVisible('#fTags'), true, 'editing shows everything');
  await page.keyboard.press('Escape');
});

test('an empty vault tab offers to add a key to that tab', async () => {
  await open('vault');
  await page.click('[data-vault-cat="uncensored"]');
  await page.click('#vaultEmptyFilter [data-act="add"]');
  assert.equal(await page.inputValue('#fCategory'), 'uncensored');
  assert.equal(await page.isVisible('#fCategory'), true, 'the preset is shown, not hidden');
  await page.keyboard.press('Escape');
  await page.click('[data-vault-cat="regular"]');
});

test('a button never touches the field above it', async () => {
  const gaps = {};
  const gap = (sel) => page.evaluate(s => {
    const b = document.querySelector(s), row = b.closest('.row') || b, up = row.previousElementSibling;
    return Math.round(b.getBoundingClientRect().top - up.getBoundingClientRect().bottom);
  }, sel);
  await open('universal'); gaps.guardrails = await gap('[data-act="saveGuardrails"]');
  await open('leaks'); gaps.honey = await gap('[data-act="honeyAdd"]');
  await open('team'); await page.waitForSelector('[data-act="memberConnect"]'); gaps.member = await gap('[data-act="memberConnect"]');
  await open('settings'); await page.waitForSelector('[data-act="netSave"]'); gaps.network = await gap('[data-act="netSave"]');
  assert.deepEqual(Object.entries(gaps).filter(([, g]) => g < 12), [], JSON.stringify(gaps));
});

test('the Settings gear is the red of the logo', async () => {
  const colors = {};
  for (const p of ['vault', 'settings']) {
    await open(p);
    await page.mouse.move(600, 500); await page.waitForTimeout(250);
    const shot = (await page.locator('.gear-ic').screenshot()).toString('base64');
    // The average of the gear itself: everything clearly lighter than the carbon behind it.
    colors[p] = await page.evaluate(async b64 => {
      const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height }).getContext('2d'); c.drawImage(img, 0, 0);
      const d = c.getImageData(0, 0, img.width, img.height).data, sum = [0, 0, 0]; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.max(d[i], d[i + 1], d[i + 2]) > 130) { n++; for (let k = 0; k < 3; k++) sum[k] += d[i + k]; }
      return sum.map(x => Math.round(x / n));
    }, shot);
  }
  for (const [p, rgb] of Object.entries(colors)) assert.ok(rgb.every((x, i) => Math.abs(x - [255, 74, 90][i]) <= 30), `${p}: ${rgb}`);
});
