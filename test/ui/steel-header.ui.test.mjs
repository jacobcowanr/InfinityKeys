// Steel theme: the logo plate and the page header are one sheet of steel that stays put, and the page scrolls under it.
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
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-steelhead-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-steelhead-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19622', INFINITYKEYS_GATEWAY_PORT: '19622', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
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
const size = async (width, height = 860) => { await page.setViewportSize({ width, height }); await page.waitForTimeout(150); };
/** Where the header is, whether something in the page is drawn over it, and how far the page could scroll. */
const scrolled = () => page.evaluate(async () => {
  const main = document.querySelector('#main');
  // Pages that are short get longer, so that every one of them scrolls.
  const filler = document.createElement('div'); filler.className = 'panel'; filler.textContent = 'filler'; filler.style.height = '1600px'; filler.style.flex = 'none'; main.append(filler);
  main.scrollTop = 0; await new Promise(requestAnimationFrame);
  const head = main.querySelector('.head:has(h1)'), before = head.getBoundingClientRect();
  main.scrollTop = 500; await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
  const b = head.getBoundingClientRect(), over = [];
  for (let y = b.top + 3; y < b.bottom; y += 12) for (let x = b.left + 3; x < b.right; x += 40) { const e = document.elementFromPoint(x, y); if (!head.contains(e)) over.push(`${e?.className || e?.id || e?.tagName} at ${Math.round(x)},${Math.round(y)}`); }
  const out = { moved: main.scrollTop, before: Math.round(before.top), after: Math.round(b.top), height: Math.round(b.height) - Math.round(before.height), over: over.slice(0, 3) };
  main.scrollTop = 0; filler.remove();
  return out;
});
/** The largest color difference between the window's top and one plain sheet of steel laid over it. */
async function seam() {
  const { bottom, ...clip } = await page.evaluate(() => {
    for (const e of document.querySelectorAll('.brand > *, .sidebar > :not(.brand):not(nav), #main .head:has(h1) > *')) { e.dataset.was = e.style.visibility; e.style.visibility = 'hidden'; }
    const main = document.querySelector('#main'); main.style.overflowY = 'scroll';
    return { x: 0, y: 0, width: innerWidth, height: Math.round(main.querySelector('.head:has(h1)').getBoundingClientRect().bottom), bottom: main.querySelector('.head:has(h1)').getBoundingClientRect().bottom };
  });
  await page.mouse.move(clip.width / 2, 700);
  await page.waitForTimeout(250);
  const real = (await page.screenshot({ clip })).toString('base64');
  await page.evaluate(h => {
    const d = document.createElement('div'); d.id = 'oneSheet';
    Object.assign(d.style, { position: 'fixed', left: 0, top: 0, width: '100vw', height: `${h}px`, boxSizing: 'border-box', zIndex: 9999, background: 'var(--steel-plate)', backgroundSize: `auto, 100vw ${Math.round(h)}px`, backgroundOrigin: 'border-box', borderBottom: '4px solid var(--steel-line)' });
    document.body.append(d);
  }, bottom);
  await page.waitForTimeout(150);
  const sheet = (await page.screenshot({ clip })).toString('base64');
  return page.evaluate(async ([a, b]) => {
    document.querySelector('#oneSheet').remove(); document.querySelector('#main').style.overflowY = '';
    for (const e of document.querySelectorAll('[data-was]')) { e.style.visibility = e.dataset.was; delete e.dataset.was; }
    const px = async s => { const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode(); const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height); };
    const p = await px(a), q = await px(b); let worst = 0, at = '', n = 0, sum = 0;
    for (let i = 0; i < p.data.length; i++) { const d = Math.abs(p.data[i] - q.data[i]); sum += d; if (d > 3) n++; if (d > worst) { worst = d; at = `${(i >> 2) % p.width},${Math.floor((i >> 2) / p.width)}`; } }
    return { worst, at, off: +(n / p.data.length * 100).toFixed(2), mean: +(sum / p.data.length).toFixed(3) };
  }, [real, sheet]);
}

test('the page scrolls under the steel header on every page', { timeout: 90_000 }, async () => {
  const wrong = [];
  for (const [w, h] of [[1280, 860], [800, 700], [600, 700]]) {
    await size(w, h);
    for (const p of PAGES) {
      await open(p);
      const s = await scrolled();
      if (s.moved < 400 || s.before !== s.after || s.height || s.over.length) wrong.push(`${w} ${p}: ${JSON.stringify(s)}`);
    }
  }
  await size(1280);
  assert.deepEqual(wrong, []);
});

test('the steel above the sidebar and the page is one sheet, scrollbar included', { timeout: 60_000 }, async () => {
  const wrong = [];
  for (const [w, h] of [[1440, 860], [1280, 860], [1000, 700], [800, 700], [600, 700]]) {
    await size(w, h);
    for (const p of ['home', 'vault', 'agents', 'settings']) {
      await open(p);
      const s = await seam();
      // A header that ends on part of a pixel blurs the grain a little; a real seam differs by far more than this.
      if (s.worst > 30 || s.mean > 1.5) wrong.push(`${w} ${p}: differs by ${s.worst} at ${s.at}, ${s.off}% of it, ${s.mean} on average`);
    }
  }
  await size(1280);
  assert.deepEqual(wrong, []);
});

test('the scrollbar starts below the steel', async () => {
  await open('settings');
  const [track, head] = await page.evaluate(() => [parseFloat(getComputedStyle(document.querySelector('#main'), '::-webkit-scrollbar-track').marginTop), document.querySelector('#main .head:has(h1)').getBoundingClientRect().height]);
  assert.ok(head > 0 && Math.abs(track - head) < .1, `track starts at ${track}, header is ${head}`);
});

test('what you jump to or tab to is never under the header', async () => {
  await open('settings');
  const under = [];
  for (const id of await page.$$eval('.settings-index button', els => els.map(e => e.dataset.target))) {
    await page.click(`.settings-index button[data-target="${id}"]`);
    await page.waitForTimeout(60);
    const s = await page.evaluate(i => { const r = q => document.querySelector(q).getBoundingClientRect(); return { head: r('#main .head:has(h1)').bottom, top: r('#' + i).top, index: r('.settings-index').top }; }, id);
    if (s.top < s.head || s.index < s.head) under.push(`${id}: ${JSON.stringify(s)}`);
  }
  // Backwards through the whole page from its end.
  await page.evaluate(() => { const all = [...document.querySelectorAll('#main :is(button, input, select, summary)')].filter(e => e.checkVisibility() && !e.disabled); all.at(-1).focus(); });
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Shift+Tab');
    const s = await page.evaluate(() => { const e = document.activeElement, h = document.querySelector('#main .head:has(h1)'); if (!e.closest('#main') || h.contains(e) || e.closest('.settings-index')) return null; return { what: e.id || e.textContent.trim().slice(0, 30), top: e.getBoundingClientRect().top, head: h.getBoundingClientRect().bottom }; });
    if (s && s.top < s.head) under.push(`focus on ${s.what}: ${s.top} is above ${s.head}`);
  }
  assert.deepEqual(under, []);
});

test('news about an update sits below the header, so the steel stays whole', async () => {
  for (const p of ['home', 'vault', 'agents']) {
    await open(p);
    const s = await page.evaluate(() => {
      const main = document.querySelector('#main'), b = document.createElement('div'); b.className = 'update-banner'; b.textContent = 'x';
      main.querySelector('.head:has(h1)').after(b);
      const r = { head: main.querySelector('.head:has(h1)').getBoundingClientRect(), banner: b.getBoundingClientRect(), top: main.getBoundingClientRect().top }; b.remove();
      return [Math.round(r.head.top - r.top), r.banner.top >= r.head.bottom];
    });
    assert.deepEqual(s, [0, true], p);
  }
  // Where the app itself puts it.
  const js = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.match(js, /querySelector\('\.head:has\(h1\)'\)\?*\.insertAdjacentHTML\('afterend', updateBanner\(\)\)/);
});

test('a very short window gives its room to the page, and other looks keep their scrolling header', async () => {
  const pos = () => page.evaluate(() => getComputedStyle(document.querySelector('#main .head:has(h1)')).position);
  await size(900, 420); await open('vault');
  assert.equal(await pos(), 'static', 'short window');
  await size(1280);
  await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'dark' })));
  try { await open('settings'); assert.equal(await pos(), 'static', 'Dark'); }
  finally { await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'steel' }))); }
});
