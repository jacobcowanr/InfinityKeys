// Steel theme: the Agent Workspace header and tabs, and the lock screen's steel plate on carbon.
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

const RED_LINE = 'rgb(224, 24, 45)';
const RED_RING = 'rgb(255, 82, 99)';
const INK = 'rgb(255, 255, 255)', LOGO = 'rgb(255, 74, 90)';
const CARBON_PANEL = 'rgb(20, 22, 25)';
const STEEL_LIGHTEST = [0x56, 0x61, 0x6d];

let app, page, home, userData, env, workId;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a), [channel, args]);
const settle = (ms = 80) => page.waitForTimeout(ms);
// page.waitForFunction needs eval as soon as it has to wait, and the app's CSP rightly refuses that.
const until = async (fn, arg) => { for (let i = 0; i < 150; i++) { if (await page.evaluate(fn, arg)) return; await page.waitForTimeout(40); } assert.fail(`never true: ${fn}`); };
const shot = async name => { if (process.env.IK_SHOT_DIR) await page.screenshot({ path: path.join(process.env.IK_SHOT_DIR, `${name}.png`) }); };
const theme = (patch = {}) => page.evaluate(async p => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'steel', effects: true, ...p })), patch);

async function launch() {
  app = await _electron.launch({ executablePath: electronPath, args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  // No test may reach a real provider: anything that isn't this computer is refused.
  await app.evaluate(() => { const real = globalThis.fetch; globalThis.fetch = (url, opts) => /^http:\/\/127\.0\.0\.1[:/]/.test(String(url?.url || url)) ? real(url, opts) : Promise.reject(new Error('refused by the test')); });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
}
const unlock = async () => {
  await page.evaluate(() => window.ik.call('auth:passcode', 'default-pass-1'));
  await page.click('#lockVeil [data-act="unlock"]');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
};

before(async () => {
  if (process.env.IK_SHOT_DIR) fs.mkdirSync(process.env.IK_SHOT_DIR, { recursive: true });
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-steelwl-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-steelwl-ud-'));
  env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19612', INFINITYKEYS_GATEWAY_PORT: '19612', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  workId = JSON.parse(execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, encoding: 'utf8' }).trim().split('\n').at(-1)).workId;
  await launch();
  await unlock();
  await theme();
  await page.setViewportSize({ width: 1440, height: 900 });
});

after(async () => {
  try { await app?.close(); } catch {}
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

// ---- Agent Workspace ----

const openView = async v => {
  await page.evaluate(x => document.querySelector(`.sidebar [data-view="${x}"]`).click(), v);
  await page.waitForSelector('#main .head:has(h1)');
  await settle();
};
const openTab = async id => {
  await page.evaluate(x => document.querySelector(`.ws-tabs [data-tab="${x}"]`).click(), id);
  await page.waitForSelector(`.ws-tabs [data-tab="${id}"][aria-selected="true"]`);
  await page.waitForSelector({ chat: '#wsChat', tools: '#wsTools', advanced: '#wsAdvanced' }[id]);
  await settle();
};
const language = async code => {
  await openView('settings');
  await page.waitForSelector('#desktopLanguage');
  await page.selectOption('#desktopLanguage', code);
  await settle();
};

/** Luminance contrast of two [r, g, b] colors, in the page so every check measures the same way. */
const installContrast = () => page.evaluate(() => {
  const lum = c => { const v = c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  window.ikRatio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  window.ikRgb = s => { const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/.exec(s); return m ? [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]] : null; };
});

const headerGeometry = () => page.evaluate(() => {
  const main = document.querySelector('#main'), head = main.querySelector('.ws-head'), tabs = head.querySelector('.ws-tabs');
  const s = getComputedStyle(head), m = main.getBoundingClientRect(), h = head.getBoundingClientRect();
  const items = [...head.querySelectorAll('h1, button')].filter(e => e.getClientRects().length).map(e => {
    const b = e.getBoundingClientRect();
    return { name: e.dataset.tab || e.dataset.ws || e.tagName, left: b.left, right: b.right, top: b.top, bottom: b.bottom, cut: e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 4 };
  });
  const overlaps = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const a = items[i], b = items[j];
    if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) overlaps.push(`${a.name}/${b.name}`);
  }
  return {
    line: s.borderBottomColor, lineWidth: s.borderBottomWidth, bg: s.backgroundImage,
    gaps: [h.top - m.top, h.left - m.left, m.left + main.clientWidth - h.right].map(Math.round).map(Math.abs),
    cut: items.filter(i => i.cut).map(i => i.name),
    outside: items.filter(i => i.left < h.left - 1 || i.right > h.right + 1 || i.top < h.top - 1 || i.bottom > h.bottom + 1).map(i => i.name),
    overlaps,
    offLine: [...tabs.querySelectorAll('button')].map(b => Math.round(h.bottom - 4 - b.getBoundingClientRect().bottom)).filter(d => Math.abs(d) > 1),
    pageOverflow: document.documentElement.scrollWidth > innerWidth,
    mainOverflow: main.scrollWidth - main.clientWidth,
  };
});

test('workspace has a saved conversation, so the New chat button is on the header too', async () => {
  // The provider request is refused by the test; the question is still saved as a conversation.
  await openView('agents');
  await ik('agentws:send', { chatId: null, text: 'hello from the test', pick: { mode: 'auto' }, files: [], folder: null });
  await openView('home');
  await openView('agents');
  await page.locator('.ws-head .ws-new').waitFor();
});

test('workspace header is a steel plate with a red line, and the tabs sit on it at every width, tab and language', { timeout: 180_000 }, async () => {
  for (const locale of ['en', 'fr-CA']) {
    await language(locale);
    await openView('agents');
    for (const width of [1440, 1000, 800, 700, 400]) {
      await page.setViewportSize({ width, height: 900 });
      for (const id of ['chat', 'tools', 'advanced']) {
        await openTab(id);
        const g = await headerGeometry(), at = `${locale} ${width}px ${id}`;
        assert.deepEqual([g.line, g.lineWidth], [RED_LINE, '4px'], at);
        assert.match(g.bg, /linear-gradient/, at);
        assert.deepEqual(g.gaps, [0, 0, 0], `${at}: the plate reaches the top and both sides`);
        assert.deepEqual({ cut: g.cut, outside: g.outside, overlaps: g.overlaps }, { cut: [], outside: [], overlaps: [] }, at);
        assert.deepEqual(g.offLine, [], `${at}: the tabs rest on the red line`);
        assert.equal(g.pageOverflow, false, `${at}: no sideways page scroll`);
        assert.ok(g.mainOverflow <= 0, `${at}: main overflows by ${g.mainOverflow}px`);
        await page.evaluate(() => document.activeElement?.blur());   // a scripted click leaves a ring a mouse wouldn't
        await shot(`ws-${locale}-${width}-${id}`);
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await language('en');
});

test('the open tab is carbon with a red line; the other two are readable ink on steel', async () => {
  await installContrast();
  await openView('agents');
  for (const id of ['chat', 'tools', 'advanced']) {
    await openTab(id);
    await page.mouse.move(0, 899);
    const tabs = await page.locator('.ws-tabs button').evaluateAll(list => list.map(b => {
      const s = getComputedStyle(b);
      return { id: b.dataset.tab, on: b.getAttribute('aria-selected') === 'true', color: s.color, bg: s.backgroundColor, line: s.borderBottomColor, lineWidth: s.borderBottomWidth };
    }));
    assert.equal(tabs.length, 3);
    for (const t of tabs.filter(t => t.on)) {
      assert.deepEqual([t.id, t.bg, t.line, t.lineWidth], [id, CARBON_PANEL, RED_LINE, '3px'], `${id} selected`);
      assert.ok(await page.evaluate(t => window.ikRatio(window.ikRgb(t.color).slice(0, 3), window.ikRgb(t.bg).slice(0, 3)), t) >= 4.5, `${id}: selected text ${t.color} on ${t.bg}`);
    }
    const others = tabs.filter(t => !t.on);
    assert.equal(others.length, 2);
    for (const t of others) {
      assert.equal(t.bg, 'rgba(0, 0, 0, 0)', `${t.id}: the steel shows through`);
      assert.ok(await page.evaluate(([c, steel]) => window.ikRatio(window.ikRgb(c).slice(0, 3), steel), [t.color, STEEL_LIGHTEST]) >= 4.5, `${t.id}: ${t.color} on #56616d`);
    }
    const other = page.locator(`.ws-tabs button[data-tab="${others[0].id}"]`);
    await other.hover();
    await settle(200);
    const hover = await other.evaluate((b, steel) => {
      const s = getComputedStyle(b), over = window.ikRgb(s.backgroundColor), a = over[3];
      const mixed = steel.map((v, i) => Math.round(over[i] * a + v * (1 - a)));
      return window.ikRatio(window.ikRgb(s.color).slice(0, 3), mixed);
    }, STEEL_LIGHTEST);
    assert.ok(hover >= 4.5, `${others[0].id} hovered: ${hover}`);
  }
  const box = await page.locator('.ws-tabs').evaluate(el => { const s = getComputedStyle(el); return [s.backgroundColor, s.borderTopWidth]; });
  assert.deepEqual(box, ['rgba(0, 0, 0, 0)', '0px'], 'no carbon box around the tabs');
});

const ring = async locator => {
  await page.keyboard.press('Shift');
  await page.keyboard.press('Tab');   // the last thing used was the keyboard, so focus() shows the ring
  return locator.evaluate(el => {
    el.focus();
    const s = getComputedStyle(el);
    return { focused: document.activeElement === el && el.matches(':focus-visible'), style: s.outlineStyle, color: s.outlineColor, width: s.outlineWidth };
  });
};
const expected = color => ({ focused: true, style: 'solid', color, width: '2px' });

test('focus rings are white on the steel header and red on the carbon below', async () => {
  await openView('agents');
  await openTab('chat');
  for (const sel of ['.ws-head .ws-new', '.ws-tabs [data-tab="chat"]', '.ws-tabs [data-tab="tools"]', '.ws-tabs [data-tab="advanced"]'])
    assert.deepEqual(await ring(page.locator(sel)), expected(INK), sel);
  await page.locator('.ws-tabs [data-tab="chat"]').focus();
  await page.keyboard.press('ArrowRight');   // the arrow keys move along the tabs and open them
  await page.waitForSelector('.ws-tabs [data-tab="tools"][aria-selected="true"]');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.tab, getComputedStyle(document.activeElement).outlineColor]), ['tools', INK]);
  for (const id of ['chat', 'tools', 'advanced']) {
    await openTab(id);
    const below = page.locator({ chat: '#wsChat', tools: '#wsTools', advanced: '#wsAdvanced' }[id]).locator('button:visible:enabled, select:visible:enabled, summary:visible').first();
    assert.deepEqual(await ring(below), expected(RED_RING), `${id}: first control below the header`);
  }
});

test('a link color the person chose still wins the focus ring on the carbon', async () => {
  await theme({ linkColor: '#40c060' });
  const own = 'rgb(64, 192, 96)';
  await openView('agents');
  await openTab('tools');
  assert.deepEqual(await ring(page.locator('#wsTools select:enabled').first()), expected(own), 'workspace');
  assert.deepEqual(await ring(page.locator('.ws-tabs [data-tab="tools"]')), expected(INK), 'the plate keeps its white ring');
  await ik('lock:now');
  await page.waitForSelector('#lockVeil [data-act="unlock"]');
  for (const sel of ['#lockVeil [data-act="unlock"]', '#lockProfileSel', '#lockLanguage'])
    assert.deepEqual(await ring(page.locator(sel)), expected(own), sel);
  await unlock();
  await theme({ linkColor: null });
});

test('with effects off the workspace header has no texture and keeps its red line', async () => {
  await theme({ effects: false });
  await openView('agents');
  await openTab('chat');
  const head = await page.locator('.ws-head').evaluate(el => { const s = getComputedStyle(el); return [s.backgroundImage, s.backgroundColor, s.borderBottomColor]; });
  assert.deepEqual(head, ['none', 'rgb(45, 52, 60)', RED_LINE]);
  assert.equal(await page.locator('.ws-tabs [aria-selected="true"]').evaluate(el => getComputedStyle(el).borderBottomColor), RED_LINE);
  await theme();
});

// ---- lock screen ----

const lockGeometry = () => page.evaluate(() => {
  const veil = document.querySelector('#lockVeil'), card = veil.querySelector(':scope > div');
  veil.scrollTop = 0;
  const logo = card.querySelector('.ik-mark-lg'), p = getComputedStyle(card, '::before'), c = card.getBoundingClientRect();
  const rect = e => { const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
  const inner = c.top + card.clientTop, height = parseFloat(p.height), line = parseFloat(p.borderBottomWidth);
  const plateTop = inner + parseFloat(p.top), steelBottom = plateTop + (p.boxSizing === 'border-box' ? height - line : height);
  return {
    plate: { content: p.content, position: p.position, bg: p.backgroundImage, color: p.backgroundColor, top: p.top, line: p.borderBottomColor, width: p.borderBottomWidth, spans: Math.abs(parseFloat(p.width) - card.clientWidth) <= 1 },
    plateTop, steelBottom, lineBottom: steelBottom + line,
    card: rect(card), logo: rect(logo), heading: rect(card.querySelector('#lockTitle')), stroke: getComputedStyle(logo.querySelector('g')).stroke,
    text: [...card.querySelectorAll('h2, p, label, button, input, select')].map(e => ({ name: e.id || e.tagName, ...rect(e) })),
    cardBg: getComputedStyle(card).backgroundColor, veilBg: getComputedStyle(veil).backgroundImage, veilColor: getComputedStyle(veil).backgroundColor,
  };
});

/** Every word on the card and the language choice, measured against what is actually behind it. */
const lowContrast = () => page.evaluate(() => {
  const opaque = el => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); if (s.backgroundImage.includes('gradient') && !s.backgroundImage.includes('url(') && e.matches('button')) return [...s.backgroundImage.matchAll(/rgba?\([^)]*\)/g)].map(m => window.ikRgb(m[0]).slice(0, 3)); const c = window.ikRgb(s.backgroundColor); if (c && c[3] === 1) return [c.slice(0, 3)]; } return [[14, 15, 17]]; };
  const bad = [];
  for (const el of [...document.querySelectorAll('#lockVeil > div *, #lockLanguage')]) {
    if (!el.getClientRects().length || el.closest('svg') || el.tagName === 'OPTION') continue;
    const words = el.matches('select, input') || [...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim());
    if (!words) continue;
    const color = window.ikRgb(getComputedStyle(el).color).slice(0, 3);
    for (const behind of opaque(el)) if (window.ikRatio(color, behind) < 4.5) bad.push({ el: el.id || el.tagName, color, behind });
  }
  return bad;
});

async function assertSteelLock(at) {
  await installContrast();
  const g = await lockGeometry();
  assert.match(g.veilBg, /url\("data:image\/svg/, `${at}: carbon weave`);
  assert.notEqual(g.plate.content, 'none', `${at}: the card has a plate`);
  assert.equal(g.plate.position, 'absolute', at);
  assert.match(g.plate.bg, /url\(.*linear-gradient/, `${at}: brushed steel`);
  assert.deepEqual([g.plate.top, g.plate.line, g.plate.width, g.plate.spans], ['0px', RED_LINE, '4px', true], at);
  assert.equal(g.cardBg, CARBON_PANEL, `${at}: carbon card body`);
  assert.ok(g.logo.top >= g.plateTop && g.logo.bottom <= g.steelBottom, `${at}: the logo is inside the plate ${JSON.stringify(g)}`);
  assert.equal(g.stroke, LOGO, `${at}: red logo`);
  assert.ok(g.heading.top >= g.lineBottom + 12, `${at}: the heading starts below the red line (${g.heading.top} vs ${g.lineBottom})`);
  for (const t of g.text) assert.ok(t.top >= g.lineBottom, `${at}: ${t.name} is not on the steel`);
  assert.deepEqual(await lowContrast(), [], `${at}: text contrast`);
}
const focused = () => page.evaluate(() => document.activeElement.id || document.activeElement.dataset.act || document.activeElement.tagName);
/** The window is 420px high: nothing on top of anything else, and both ends can be scrolled to. */
async function assertShortWindow(at) {
  for (const [width, height] of [[1280, 420], [400, 420]]) {
    await page.setViewportSize({ width, height });
    await settle();
    const b = await page.evaluate(() => {
      const veil = document.querySelector('#lockVeil');
      const r = q => { const x = veil.querySelector(q).getBoundingClientRect(); return { left: x.left, top: x.top, right: x.right, bottom: x.bottom }; };
      veil.scrollTop = 0;
      const top = r(':scope > div').top;
      veil.scrollTop = veil.scrollHeight;
      return { top, card: r(':scope > div'), lang: r('#lockLanguage'), sideways: veil.scrollWidth - veil.clientWidth, height: innerHeight };
    });
    const where = `${at} at ${width}x${height}`;
    assert.ok(b.top >= 0, `${where}: the top of the card is reachable`);
    assert.ok(b.lang.top >= b.card.bottom + 8 || b.lang.right <= b.card.left, `${where}: the language choice covers the card ${JSON.stringify(b)}`);
    assert.ok(b.lang.bottom <= b.height, `${where}: the language choice is reachable`);
    assert.ok(b.sideways <= 0, `${where}: no sideways scroll`);
    await shot(`lock-${at}-${width}x${height}-end`);
    await page.evaluate(() => { document.querySelector('#lockVeil').scrollTop = 0; });
    await shot(`lock-${at}-${width}x${height}`);
  }
  await page.setViewportSize({ width: 1280, height: 860 });
}

test('lock screen with a passcode and two profiles: carbon weave, steel plate, logo on the plate', async () => {
  await openView('home');
  await page.setViewportSize({ width: 1280, height: 860 });
  await ik('lock:now');
  await page.waitForSelector('#lockVeil #lockProfileSel');
  await settle(150);
  assert.equal(await focused(), 'unlock', 'the unlock button still gets the focus');
  for (const code of ['en', 'fr-CA']) {
    await page.selectOption('#lockLanguage', code);
    await assertSteelLock(`passcode ${code}`);
    await shot(`lock-passcode-${code}`);
    await assertShortWindow(`passcode-${code}`);
  }
  await page.selectOption('#lockLanguage', 'en');
  for (const sel of ['#lockVeil [data-act="unlock"]', '#lockProfileSel', '#lockLanguage'])
    assert.deepEqual(await ring(page.locator(sel)), expected(RED_RING), sel);
});

test('with effects off the lock screen is flat carbon and flat steel', async () => {
  await page.evaluate(() => window.IKTheme.apply({ ...window.IKTheme.current(), effects: false }));
  const g = await lockGeometry();
  assert.deepEqual([g.veilBg, g.veilColor], ['none', 'rgb(14, 15, 17)']);
  assert.deepEqual([g.plate.bg, g.plate.color, g.plate.line], ['none', 'rgb(45, 52, 60)', RED_LINE]);
  await shot('lock-effects-off');
  await page.evaluate(() => window.IKTheme.apply({ ...window.IKTheme.current(), effects: true }));
});

test('lock screen offering Touch ID, and Windows Hello with its second button, and Windows recovery, all fit the same plate', async () => {
  const state = await ik('state:get');
  // Only the answer is replaced: these two need hardware the test can't use. Nothing is unlocked here.
  const answer = async (unlockWith, more = {}) => {
    await app.evaluate(({ ipcMain, BrowserWindow }, d) => { ipcMain.removeHandler('state:get'); ipcMain.handle('state:get', () => ({ ok: true, data: d })); BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }); }, { ...state, unlockWith, ...more });
  };
  await answer('touchid');
  await page.locator('#lockVeil [data-act="unlock"]', { hasText: 'Touch ID' }).waitFor();
  await assertSteelLock('touchid');
  await shot('lock-touchid');
  await answer('windows-hello');
  await page.locator('#lockVeil [data-method="passcode"]').waitFor();
  await assertSteelLock('windows-hello');
  await assertShortWindow('windows-hello');
  await answer('windows-hello', { dpapiRecovery: true });
  await page.locator('#lockTitle', { hasText: 'Windows vault recovery' }).waitFor();
  await assertSteelLock('windows-recovery');
  await shot('lock-windows-recovery');
  await assertShortWindow('windows-recovery');
});

test('passphrase screen with two profiles: same plate, focus stays in the passphrase field, short window scrolls', async () => {
  await app.close();
  const cryptoUrl = JSON.stringify(pathToFileURL(path.join(root, 'src/core/crypto.js')).href);
  for (const [profile, pass] of [[null, PASS], [workId, WORK_PASS]])
    execFileSync('node', ['--input-type=module', '-e', `const C = await import(${cryptoUrl}); C.enablePassphrase(${JSON.stringify(pass)});`], { env: { ...env, ...(profile ? { INFINITYKEYS_PROFILE: profile } : {}) } });
  await launch();
  assert.equal((await ik('state:get')).sealed, true);
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.locator('#vaultPass').waitFor();
  await settle(300);
  assert.equal(await focused(), 'vaultPass');
  // The color mode is saved inside the encrypted vault, so a sealed start can't read it. Set it on the page to check the styling.
  await page.evaluate(() => window.IKTheme.apply({ theme: 'steel', effects: true }));
  await settle(400);   // the buttons fade to their new colors
  assert.equal(await page.locator('#lockProfileSel option').count(), 2);
  for (const code of ['en', 'fr-CA']) {
    await page.selectOption('#lockLanguage', code);
    await assertSteelLock(`passphrase ${code}`);
    await shot(`lock-passphrase-${code}`);
    await assertShortWindow(`passphrase-${code}`);
  }
  await page.selectOption('#lockLanguage', 'en');
  assert.deepEqual(await ring(page.locator('#lockVeil [data-act="vaultUnlock"]')), expected(RED_RING));
  await page.focus('#vaultPass');
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'vaultUnlock');
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'lockLanguage');
});
