// Steel theme: header plate, carbon sidebar and brand plate, flat controls, red markers, custom colors, forced colors and effects off.
// Set IK_UI_SHOTS=<folder> to also save screenshots.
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
const { _electron } = createRequire(import.meta.url)('playwright-core');
const electronPath = createRequire(import.meta.url)('electron');

let app, page, home, userData;

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-steel-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-steel-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: '19611', INFINITYKEYS_GATEWAY_PORT: '19611', INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1' };
  delete env.INFINITYKEYS_PROFILE;
  delete env.INFINITYKEYS_SMOKE_DIR;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  app = await _electron.launch({ executablePath: electronPath, args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
  await page.evaluate(() => window.ik.call('auth:passcode', 'default-pass-1'));
  await page.click('#lockVeil [data-act="unlock"]');
  await page.waitForSelector('#lockVeil', { state: 'detached' });
  await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'steel', effects: true })));
});

after(async () => {
  try { await app?.close(); } catch {}
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(userData, { recursive: true, force: true });
});

const openView = async (v) => {
  await page.evaluate(x => document.querySelector(`.sidebar [data-view="${x}"]`).click(), v);
  await page.waitForSelector('#main .head:has(h1)');
  await page.waitForTimeout(80);
};

test('header plate reaches top and sides with 4px red border across widths and languages', { timeout: 90_000 }, async () => {
  for (const locale of ['en', 'fr-CA']) {
    await openView('settings');
    await page.waitForSelector('#desktopLanguage');
    await page.selectOption('#desktopLanguage', locale);
    for (const width of [1920, 1440, 1000, 800, 700]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(60);
      for (const v of ['home', 'vault', 'universal', 'activity', 'settings']) {
        await openView(v);
        const head = await page.locator('#main .head:has(h1)').evaluate(el => {
          const s = getComputedStyle(el);
          const m = document.querySelector('#main');
          const a = m.getBoundingClientRect();
          const b = el.getBoundingClientRect();
          return {
            line: s.borderBottomColor,
            width: s.borderBottomWidth,
            bg: s.backgroundImage,
            cut: el.scrollWidth > el.clientWidth,
            gaps: [b.top - a.top, b.left - a.left, a.left + m.clientWidth - b.right].map(Math.round)
          };
        });
        assert.deepEqual([head.line, head.width, head.cut], ['rgb(224, 24, 45)', '4px', false], `${locale} ${width}px ${v}`);
        assert.deepEqual(head.gaps.map(Math.abs), [0, 0, 0], `${locale} ${width}px ${v} gaps=${JSON.stringify(head.gaps)}`);
        assert.match(head.bg, /linear-gradient/, `${locale} ${width}px ${v}`);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${locale} ${width}px ${v} horizontal overflow`);
      }
    }
  }
  await openView('settings');
  await page.selectOption('#desktopLanguage', 'en');
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('every text element inside the plate has >= 4.5:1 contrast against #56616d', async () => {
  for (const v of ['home', 'vault', 'universal', 'activity', 'settings']) {
    await openView(v);
    const bad = await page.locator('#main .head:has(h1)').evaluate(head => {
      const lum = ([r, g, b]) => {
        const c = [r, g, b].map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      };
      const steel = [0x56, 0x61, 0x6d];
      const ratio = (rgb) => {
        const x = lum(rgb), y = lum(steel);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      };
      const parseRgb = (str) => {
        const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(str);
        return m ? [+m[1], +m[2], +m[3]] : null;
      };
      const issues = [];
      for (const el of head.querySelectorAll('*')) {
        if (el.closest('.btn:not(.link)') || el.closest('.sr-only') || !el.getClientRects().length) continue;
        const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim());
        if (!hasText) continue;
        const color = getComputedStyle(el).color;
        const rgb = parseRgb(color);
        if (!rgb || ratio(rgb) < 4.5) issues.push({ tag: el.tagName, cls: el.className, color, text: el.textContent.trim().slice(0, 40) });
      }
      return issues;
    });
    assert.deepEqual(bad, [], `${v} low-contrast text on plate`);
  }
});

test('a second .head on Free Providers has no steel plate', async () => {
  await page.evaluate(() => {
    const b = document.createElement('button');
    b.dataset.goto = 'providers';
    document.querySelector('#main').append(b);
    b.click();
    b.remove();
  });
  await page.waitForSelector('#main .catalog-head');
  const second = await page.locator('#main .head:not(:has(h1))').first().evaluate(el => {
    const s = getComputedStyle(el);
    return { bg: s.backgroundImage, borderBottomWidth: s.borderBottomWidth };
  });
  assert.equal(second.bg, 'none');
  assert.notEqual(second.borderBottomWidth, '4px');
});

test('effects off removes url() textures from the plate', async () => {
  await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'steel', effects: false })));
  await openView('vault');
  const bg = await page.locator('#main .head:has(h1)').evaluate(el => getComputedStyle(el).backgroundImage);
  assert.equal(bg.includes('url('), false, `expected no url( in ${bg}`);
  await page.evaluate(async () => window.IKTheme.apply(await window.ik.call('appearance:set', { theme: 'steel', effects: true })));
});

// ---------- Sidebar, controls, tabs, rows and panels (Task 3) ----------
const RED = 'rgb(224, 24, 45)', INK = 'rgb(255, 255, 255)', LOGO = 'rgb(255, 74, 90)', CARBON = 'rgb(14, 15, 17)';
const NAV_PAGES = ['home', 'vault', 'universal', 'agentkeys', 'leaks', 'activity', 'team', 'settings'];
const ALL_PAGES = ['home', 'vault', 'universal', 'agentkeys', 'leaks', 'diagnostics', 'spend', 'audit', 'monitor', 'team', 'settings', 'providers'];

const appearance = (patch) => page.evaluate(async p => window.IKTheme.apply(await window.ik.call('appearance:set', p)), patch);
const go = async (v) => {
  await page.evaluate(([x, nav]) => {
    if (nav) return document.querySelector(`.sidebar [data-view="${x}"]`).click();
    const b = document.createElement('button');
    b.dataset.goto = x;
    document.querySelector('#main').append(b);
    b.click();
    b.remove();
  }, [v, NAV_PAGES.includes(v)]);
  await page.waitForSelector('#main .head:has(h1)');
  await page.waitForTimeout(220);   // colors fade for up to .18s
};
const width = async (w, height = 900) => { await page.setViewportSize({ width: w, height }); await page.waitForTimeout(80); };
const css = (selector, props, pseudo) => page.locator(selector).first().evaluate((el, [ps, pe]) => {
  const s = getComputedStyle(el, pe);
  return Object.fromEntries(ps.map(p => [p, s.getPropertyValue(p)]));
}, [props, pseudo || null]);
const openFirstKey = async () => {
  await go('vault');
  const first = page.locator('#vaultList .vrow-open').first();
  if (await first.isVisible()) await first.click();   // a narrow window keeps the key open in place of the list
  await page.waitForSelector('#vaultList .vrow-open[aria-current="true"]', { state: 'attached' });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(220);
};

// Text below 4.5:1 on what is painted behind it. Plates (.head, .brand) have their own checks against steel.
const lowContrast = (rootSelector) => page.evaluate((selector) => {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const pixel = () => [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  const paint = (color, alpha = 1) => { ctx.globalAlpha = alpha; ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); ctx.globalAlpha = 1; };
  const lum = c => c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const issues = [];
  for (const el of document.querySelectorAll(`${selector} *`)) {
    if (el.closest('.head, .brand, .sr-only, :disabled, svg, option') || !el.getClientRects().length) continue;
    if (getComputedStyle(el).visibility !== 'visible') continue;
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.nodeValue.trim())) continue;
    const chain = []; for (let n = el; n; n = n.parentElement) chain.unshift(n);
    let opacity = 1, stops = null;
    paint('#0e0f11');
    for (const n of chain) {
      const s = getComputedStyle(n);
      opacity *= Number(s.opacity);
      if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') { paint(s.backgroundColor); stops = null; }
      // A full-size gradient is a fill (the main button); a thin sized one is only an underline or marker.
      if (s.backgroundImage.startsWith('linear-gradient') && s.backgroundSize === 'auto') stops = s.backgroundImage.match(/rgba?\([^)]*\)/g);
    }
    const under = pixel(), color = getComputedStyle(el).color;
    const worst = Math.min(...(stops || [null]).map(stop => {
      paint(`rgb(${under})`); if (stop) paint(stop);
      const bg = pixel();
      paint(color, opacity);
      return ratio(pixel(), bg);
    }));
    if (worst < 4.5) issues.push({ tag: el.tagName, cls: String(el.className), color, ratio: +worst.toFixed(2), text: el.textContent.trim().slice(0, 40) });
  }
  return issues;
}, rootSelector);

test('the sidebar is carbon weave with a steel plate behind the logo, up to the window edge', async () => {
  await go('vault');
  for (const w of [1920, 1440, 1000, 800]) {
    await width(w);
    const side = await css('.sidebar', ['background-image', 'background-color']);
    assert.match(side['background-image'], /url\(/, `${w}px weave`);
    assert.equal(side['background-color'], CARBON, `${w}px`);
    const plate = await page.locator('.brand').evaluate(el => {
      const s = getComputedStyle(el), side = el.parentElement, a = side.getBoundingClientRect(), b = el.getBoundingClientRect();
      const logo = el.querySelector('.logo').getBoundingClientRect(), name = el.querySelector('.brand-name'), n = name.getBoundingClientRect();
      return {
        bg: s.backgroundImage, line: s.borderBottomColor, lineWidth: s.borderBottomWidth,
        gaps: [b.top - a.top, b.left - a.left, a.right - b.right].map(x => Math.abs(Math.round(x))),   // over the sidebar's own edge too, so the sheet isn't cut
        logoTop: logo.top, logoInside: logo.left >= b.left && logo.right <= b.right && logo.bottom <= b.bottom - 4,
        nameShown: getComputedStyle(name).display !== 'none', nameInside: n.right <= b.right,
        nameColor: getComputedStyle(name).color, nameFill: getComputedStyle(name).webkitTextFillColor,
        stroke: getComputedStyle(el.querySelector('.logo g')).stroke, logoFilter: getComputedStyle(el.querySelector('.logo')).filter,
      };
    });
    assert.match(plate.bg, /linear-gradient/, `${w}px brand plate`);
    assert.deepEqual([plate.line, plate.lineWidth], [RED, '4px'], `${w}px brand line`);
    assert.deepEqual(plate.gaps, [0, 0, 0], `${w}px brand plate reaches the top and both sides`);
    assert.ok(plate.logoTop >= 36, `${w}px logo stays below the Mac window buttons: ${plate.logoTop}`);
    assert.equal(plate.logoInside, true, `${w}px logo inside plate`);
    assert.deepEqual([plate.stroke, plate.logoFilter], [LOGO, 'none'], `${w}px logo red`);
    const eye = await css('.brand .ik-eye', ['stroke', 'stroke-width']); assert.deepEqual([eye.stroke, eye['stroke-width']], [LOGO, '31px'], `${w}px the dot in the logo`);
    assert.equal(plate.nameShown, w >= 960, `${w}px name`);
    if (plate.nameShown) assert.deepEqual([plate.nameColor, plate.nameFill, plate.nameInside], [INK, INK, true], `${w}px name ink`);
  }
  await width(1440);
});

test('the open page has a 3px red marker, a red line sits above the bottom row, and the rest stays quiet', async () => {
  for (const w of [1440, 800]) {
    await width(w);
    await go('vault');
    const mark = await css('#nav button.active', ['width', 'background-color', 'content'], '::before');
    assert.deepEqual([mark.width, mark['background-color'], mark.content], ['3px', RED, '""'], `${w}px marker`);
    const row = await css('#nav button.active', ['background-color', 'color']);
    assert.equal(row['color'], 'rgb(255, 255, 255)');
    assert.notEqual(row['background-color'], 'rgba(0, 0, 0, 0)', 'light row highlight');
    const bottom = await css('.nav-bottom', ['border-top-color', 'border-top-width']);
    assert.deepEqual([bottom['border-top-color'], bottom['border-top-width']], [RED, '1px']);
    assert.match((await css('.gear-ic', ['filter'])).filter, /grayscale\(1\)/);
    assert.equal((await css('.wm-logo', ['opacity'])).opacity, '0', 'no watermark');
    await go('settings');
    const gear = await css('.nav-bottom [data-view="settings"]', ['width', 'background-color'], '::before');
    assert.deepEqual([gear.width, gear['background-color']], ['3px', RED], `${w}px Settings is the open page`);
    assert.deepEqual(await lowContrast('.sidebar'), [], `${w}px sidebar text`);
  }
  await width(1440);
  await go('vault');
  await page.focus('#nav button[data-view="home"]');
  await page.keyboard.press('Tab');
  assert.equal((await css('#nav button:focus-visible', ['outline-color']))['outline-color'], 'rgb(255, 82, 99)', 'red focus ring on carbon');
});

test('under 720px the top strip is steel, the menu drawer is carbon, and both are readable', async () => {
  await width(700);
  await go('vault');
  assert.equal((await css('.brand', ['display'])).display, 'none');
  const strip = await css('.sidebar', ['background-image', 'background-color']);
  assert.equal(strip['background-image'], (await css('#main .head:has(h1)', ['background-image']))['background-image'], 'the same steel as the header');
  const onSteel = await page.evaluate(() => {
    const lum = c => c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
    const steel = lum([0x56, 0x61, 0x6d]);   // the lightest part of the plate
    return [...document.querySelectorAll('.sidebar :is(.nav-menu-btn, .nav-pal-btn)')].filter(el => el.getClientRects().length).map(el => {
      const ink = lum(getComputedStyle(el).color.match(/\d+/g).slice(0, 3).map(Number));
      return { text: el.textContent.trim(), ok: (Math.max(ink, steel) + .05) / (Math.min(ink, steel) + .05) >= 4.5 };
    });
  });
  assert.equal(onSteel.length, 2, 'Menu and Search are in the strip');
  assert.deepEqual(onSteel.filter(b => !b.ok), [], 'strip text on steel');
  await page.click('#navMenuBtn');
  await page.waitForTimeout(250);
  const drawer = await css('#nav', ['background-color', 'background-image']);
  assert.deepEqual([drawer['background-color'], drawer['background-image']], [CARBON, 'none']);
  assert.equal((await css('#nav button.active', ['background-color'], '::before'))['background-color'], RED);
  assert.deepEqual(await lowContrast('#nav'), [], 'drawer text');
  await page.keyboard.press('Escape');
  await width(1440);
});

test('buttons are flat: dark with a gray edge, red text and edge to delete, the main one keeps its gradient', async () => {
  await width(1440);
  for (const v of ['vault', 'team', 'settings', 'universal']) {
    await go(v);
    const buttons = await page.evaluate(() => [...document.querySelectorAll('#main .btn:not(.link):not(.srv-go):not(.srv-halt):not(.quiet)')]
      .filter(el => !el.closest('.head') && el.getClientRects().length)
      .map(el => { const s = getComputedStyle(el); return { text: el.textContent.trim().slice(0, 30), primary: el.classList.contains('primary'), danger: el.classList.contains('danger') || el.classList.contains('swap'), shadow: s.boxShadow, edge: s.borderTopColor, color: s.color, fill: s.backgroundColor, image: s.backgroundImage }; }));
    for (const b of buttons) {
      assert.equal(b.shadow, 'none', `${v} "${b.text}" glow`);
      if (b.primary) { if (!b.danger) assert.match(b.image, /linear-gradient/, `${v} "${b.text}" main button gradient`); continue; }
      assert.equal(b.image, 'none', `${v} "${b.text}" flat`);
      if (b.danger) {
        assert.equal(b.color, 'rgb(255, 133, 146)', `${v} "${b.text}" red text`);
        assert.equal(b.edge, 'rgba(255, 133, 146, 0.6)', `${v} "${b.text}" red edge`);
      } else {
        assert.equal(b.edge, 'rgb(107, 114, 122)', `${v} "${b.text}" gray edge`);
        assert.equal(b.fill, 'rgb(26, 29, 33)', `${v} "${b.text}" dark fill`);
      }
    }
    if (v === 'vault') {
      const add = await css('#main .head [data-act="add"].btn.primary', ['background-image', 'color', 'border-top-color']);
      assert.ok(add['background-image'].includes(RED), `Add key button is red: ${add['background-image']}`);
      assert.equal(add.color, 'rgb(255, 255, 255)');
    }
    if (v === 'settings') assert.ok(buttons.some(b => b.danger) && buttons.length > 5, 'Settings has delete and plain buttons to check');
  }
});

test('selected tabs and rows get a red line and keep light text, with effects on and off', async () => {
  await width(1440);
  for (const effects of [true, false]) {
    await appearance({ effects });
    for (const v of ['spend', 'leaks']) {   // the Vault's own tabs are red: see the next test
      await go(v);
      await page.mouse.move(0, 0);
      const tab = await css('#main .subtabs button[aria-selected="true"]', ['background-image', 'background-size', 'color']);
      assert.ok(tab['background-image'].includes(RED), `${v} effects=${effects} underline: ${tab['background-image']}`);
      assert.match(tab['background-size'], /100% 3px/, `${v} underline size`);
      assert.equal(tab.color, 'rgb(214, 218, 221)', `${v} light tab text`);
    }
    await openFirstKey();
    const row = await css('#vaultList .vrow:has(.vrow-open[aria-current="true"])', ['background-image', 'background-size']);
    assert.ok(row['background-image'].includes(RED), `effects=${effects} row marker: ${row['background-image']}`);
    assert.match(row['background-size'], /3px 100%/);
    await go('settings');
    const seg = await css('#main .seg button[aria-pressed="true"]', ['background-image']);
    assert.ok(seg['background-image'].includes(RED), `effects=${effects} chosen option: ${seg['background-image']}`);
  }
  await appearance({ effects: true });
});

test('the Vault tabs are red, the open one is steel, and each can be read, also when empty, hovered or focused', async () => {
  // The darkest and lightest color each tab is painted with, against its words and its focus ring.
  const tabs = () => page.locator('#main .vault-tabs button').evaluateAll(all => {
    const rgb = c => c.match(/[\d.]+/g).slice(0, 3).map(Number);
    const lum = c => c.map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    return all.map(b => {
      const s = getComputedStyle(b), gradient = s.backgroundImage.split('linear-gradient')[1];
      const stops = (gradient ? gradient.match(/rgba?\([^)]*\)/g) : [s.backgroundColor]).map(rgb);
      return { name: b.textContent.trim().replace(/\s+/g, ' '), open: b.getAttribute('aria-selected') === 'true', opacity: s.opacity, stops, color: s.color,
        text: Math.min(...stops.map(x => ratio(x, rgb(s.color)))), ring: Math.min(...stops.map(x => ratio(x, rgb(s.outlineColor)))), ringWidth: s.outlineWidth };
    });
  });
  const isRed = ([r, g, b]) => r >= 120 && g < 50 && b < 60, isSteel = ([r, g, b]) => r < 90 && b > r && b - r < 30;
  try {
    for (const effects of [true, false]) for (const w of [1440, 800, 420]) {
      await appearance({ effects }); await width(w); await go('vault'); await page.mouse.move(0, 0); await page.waitForTimeout(220);
      const all = await tabs(); const at = `${w}px effects=${effects}`;
      assert.equal(all.length, 7); assert.equal(all.filter(t => t.open).length, 1);
      for (const t of all) {
        assert.ok(t.stops.every(t.open ? isSteel : isRed), `${at} ${t.name}: ${JSON.stringify(t.stops)}`);
        assert.ok(t.text >= 4.5 && t.opacity === '1', `${at} ${t.name}: ${t.text.toFixed(2)}, opacity ${t.opacity}`);
      }
      assert.ok(all.find(t => t.open).color === INK, at);
    }
    await width(1440);
    await page.hover('#main .vault-tabs button[aria-selected="false"]'); await page.waitForTimeout(220);
    for (const t of await tabs()) assert.ok(t.stops.every(t.open ? isSteel : isRed) && t.text >= 4.5, `hover ${t.name}`);
    for (const open of ['true', 'false']) {
      await page.keyboard.press('Tab');   // the ring shows for the keyboard only
      const i = await page.locator('#main .vault-tabs button').evaluateAll((all, o) => { const n = all.findIndex(b => b.getAttribute('aria-selected') === o); all[n].focus(); return n; }, open);
      await page.waitForTimeout(50);
      const t = (await tabs())[i];
      assert.ok(t.ring >= 3 && t.ringWidth === '2px', `focus on open=${open}: ${t.ring.toFixed(2)} ${t.ringWidth}`);
    }
  } finally { await appearance({ effects: true }); await width(1440); }
});

test('the Remote connections panel has the same dark steel', async () => {
  await width(1440);
  const seen = await page.evaluate(() => {
    const p = document.createElement('section'); p.className = 'panel steel'; p.innerHTML = '<h2 class="steel-plate">x</h2>'; document.querySelector('#main').append(p);
    const image = e => getComputedStyle(document.querySelector(e)).backgroundImage.split('linear-gradient')[1];
    const out = [image('#main .steel .steel-plate'), image('#main .head:has(h1)')]; p.remove(); return out;
  });
  assert.ok(seen[0]?.includes('rgb(26, 30, 35)'), seen[0]); assert.equal(seen[0], seen[1]);
});

test('panels, cards and tables are flat carbon on every page', async () => {
  await width(1440);
  for (const v of ALL_PAGES) {
    await go(v);
    const bad = await page.evaluate(() => [...document.querySelectorAll('#main :is(.panel, .card, .tablewrap, .prov, .home-agent, .uk-conn)')]
      .filter(el => el.getClientRects().length)
      .flatMap(el => { const s = getComputedStyle(el); return s.boxShadow !== 'none' || s.backdropFilter !== 'none' || !['0px', '1px'].includes(s.borderTopWidth) || (s.backgroundImage !== 'none' && !el.classList.contains('swap-panel')) ? [{ cls: el.className, shadow: s.boxShadow, filter: s.backdropFilter, edge: s.borderTopWidth, bg: s.backgroundImage.slice(0, 60) }] : []; }));
    assert.deepEqual(bad, [], `${v} is not flat`);
  }
});

test('warning panels stay amber, and the gateway dot can be seen on the steel plate', async () => {
  await width(1440);
  await go('team');
  const warning = await css('#main .team-warning', ['border-top-color', 'background-image']);
  assert.deepEqual([warning['border-top-color'], warning['background-image'].includes('255, 133, 146')], ['rgba(255, 209, 102, 0.44)', false]);
  await go('universal');
  assert.equal((await css('#main .head:has(h1) .dot.on', ['background-color']))['background-color'], 'rgb(107, 224, 178)', 'at least 3:1 on steel');
});

test('a custom button color and link color still win on Steel', async () => {
  await width(1440);
  await appearance({ buttonColor: '#2060d0', linkColor: '#ffaa00' });
  try {
    await go('vault');
    const main = await css('#main .head .btn.primary', ['background-color', 'color']);
    assert.deepEqual([main['background-color'], main.color], ['rgb(32, 96, 208)', 'rgb(255, 255, 255)']);
    assert.equal((await css('#nav button.active', ['background-color'], '::before'))['background-color'], 'rgb(255, 170, 0)', 'page marker');
    assert.equal((await css('#main .vault-tabs button[aria-selected="true"]', ['color'])).color, INK, 'the open Vault tab is steel, where a link color may be unreadable');
    await go('spend');
    const tab = await css('#main .subtabs button[aria-selected="true"]', ['background-image', 'color']);
    assert.ok(tab['background-image'].includes('rgb(255, 170, 0)'), tab['background-image']);
    assert.equal(tab.color, 'rgb(255, 170, 0)');
    await openFirstKey();
    assert.ok((await css('#vaultList .vrow:has(.vrow-open[aria-current="true"])', ['background-image']))['background-image'].includes('rgb(255, 170, 0)'));
    assert.equal((await css('.brand', ['border-bottom-color']))['border-bottom-color'], RED, 'the plate line is part of the theme');
  } finally {
    await appearance({ buttonColor: null, linkColor: null });
  }
});

test('all text on carbon is at least 4.5:1', async () => {
  await width(1440);
  for (const v of ALL_PAGES) {
    await go(v);
    assert.deepEqual(await lowContrast('#main'), [], `${v} low-contrast text`);
  }
});

test('effects off leaves the sidebar and brand plate flat, with no url()', async () => {
  await appearance({ effects: false });
  try {
    for (const w of [1440, 700]) {
      await width(w);
      await go('vault');
      const side = await css('.sidebar', ['background-image', 'background-color']);
      // Under 720px the strip is part of the steel sheet, so it is the plain steel color there.
      assert.deepEqual([side['background-image'], side['background-color']], ['none', w < 720 ? 'rgb(45, 52, 60)' : CARBON], `${w}px`);
      assert.equal((await css('.brand', ['background-image']))['background-image'].includes('url('), false);
    }
  } finally {
    await appearance({ effects: true });
    await width(1440);
  }
});

test('forced colors drop the textures and keep the open page, tab and row visible', async () => {
  await width(1440);
  await openFirstKey();
  await page.emulateMedia({ forcedColors: 'active' });
  try {
    await page.waitForTimeout(250);
    for (const s of ['.sidebar', '.brand', '#main .head:has(h1)']) assert.equal((await css(s, ['background-image']))['background-image'], 'none', s);
    const canvas = (await css('.sidebar', ['background-color']))['background-color'];
    const name = await css('.brand-name', ['color', '-webkit-text-fill-color']);
    assert.equal(name['-webkit-text-fill-color'], name.color);
    assert.notEqual(name.color, canvas);
    assert.notEqual((await css('#nav button.active', ['background-color'], '::before'))['background-color'], canvas, 'page marker');
    assert.equal((await css('#main .vault-tabs button[aria-selected="true"]', ['border-bottom-width']))['border-bottom-width'], '3px');
    for (const s of ['[aria-selected="true"]', '[aria-selected="false"]']) assert.equal((await css(`#main .vault-tabs button${s}`, ['background-image']))['background-image'], 'none', `tab ${s}`);
    assert.equal((await css('#vaultList .vrow:has(.vrow-open[aria-current="true"])', ['border-left-width']))['border-left-width'], '3px');
    for (const effects of [true, false]) {
      await appearance({ effects });
      for (const w of [1440, 700]) {
        await width(w);
        await page.waitForTimeout(220);
        for (const [s, pseudo] of [['.sidebar'], ['#main .head:has(h1)'], ['.app', '::after']]) {
          const b = await css(s, ['background-image', 'background-color'], pseudo);
          assert.deepEqual([b['background-image'], b['background-color']], ['none', canvas], `${w}px effects=${effects} ${s}${pseudo || ''}`);
        }
      }
    }
  } finally {
    await page.emulateMedia({ forcedColors: null });
    await appearance({ effects: true });
    await width(1440);
  }
});

test('nothing overflows or is cut off on any page, in English and Canadian French', { timeout: 180_000 }, async () => {
  const problems = [];
  for (const locale of ['en', 'fr-CA']) {
    await width(1440);
    await go('settings');
    await page.selectOption('#desktopLanguage', locale);
    await page.waitForTimeout(250);
    for (const w of [1920, 1440, 1000, 800, 700]) {
      await width(w);
      for (const v of ALL_PAGES) {
        await go(v);
        const found = await page.evaluate(() => {
          const out = [], main = document.querySelector('#main');
          if (document.documentElement.scrollWidth > innerWidth) out.push('window scrolls sideways');
          if (main.scrollWidth > main.clientWidth) out.push(`main scrolls sideways by ${main.scrollWidth - main.clientWidth}`);
          for (const el of document.querySelectorAll('.sidebar button, .brand-name, #main .btn, #main .subtabs button, #main .seg button')) {
            if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible' || el.closest('.sr-only')) continue;
            if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis' && !el.classList.contains('nav-profile-pill')) out.push(`cut: ${el.className || el.tagName} "${el.textContent.trim().slice(0, 30)}"`);
          }
          return out;
        });
        problems.push(...found.map(f => `${locale} ${w}px ${v}: ${f}`));
      }
    }
  }
  await width(1440);
  await go('settings');
  await page.selectOption('#desktopLanguage', 'en');
  assert.deepEqual(problems, []);
});

test('screenshots', { skip: !process.env.IK_UI_SHOTS && 'set IK_UI_SHOTS to a folder', timeout: 180_000 }, async () => {
  const dir = process.env.IK_UI_SHOTS;
  fs.mkdirSync(dir, { recursive: true });
  const shot = async name => { await page.mouse.move(0, 0); await page.waitForTimeout(250); await page.screenshot({ path: path.join(dir, `${name}.png`) }); };
  for (const w of [1920, 1440, 1000, 800, 700]) {
    await width(w);
    await openFirstKey(); await shot(`vault-${w}`);
    await go('settings'); await shot(`settings-${w}`);
  }
  await width(1440);
  for (const v of ALL_PAGES.concat('agents', 'tokens')) {
    if (v === 'agents') await page.evaluate(() => document.querySelector('.sidebar [data-view="agents"]').click()); else await go(v);
    await shot(`page-${v}`);
  }
  await go('vault'); await page.click('#main .head .btn.primary'); await shot('dialog-add-key'); await page.keyboard.press('Escape');
  await width(700); await go('vault'); await page.click('#navMenuBtn'); await shot('drawer-700'); await page.keyboard.press('Escape');
  await width(1440);
  await go('settings'); await page.locator('#dangerPanel').scrollIntoViewIfNeeded(); await shot('settings-danger');
  await go('settings'); await page.selectOption('#desktopLanguage', 'fr-CA'); await page.waitForTimeout(250);
  await width(800); await openFirstKey(); await shot('vault-fr-800');
  await width(1000); await go('settings'); await shot('settings-fr-1000');
  await go('settings'); await page.selectOption('#desktopLanguage', 'en');
  await width(1440);
  await appearance({ effects: false }); await openFirstKey(); await shot('vault-effects-off'); await appearance({ effects: true });
});
