// Real window, throwaway vault: providers are split into Model providers and API providers,
// on the Providers page and in the Add-key dropdown, so an account/API provider (Vast.ai)
// is never mistaken for a model endpoint.
import { test } from 'node:test';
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

test('provider sections separate model providers from API providers', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-prov-sections-'));
  const env = { ...process.env, INFINITYKEYS_HOME: path.join(dir, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
    INFINITYKEYS_USER_DATA: path.join(dir, 'electron'), INFINITYKEYS_GATEWAY_PORT: '19295', INFINITYKEYS_NO_STARTUP_CHECK: '1' };
  delete env.INFINITYKEYS_PROFILE; delete env.INFINITYKEYS_SMOKE_DIR;
  let app;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import { Vault } from './src/core/vault.js';
      const v = new Vault().init();
      v.addKey({ provider: 'custom', name: 'Alpha', secret: 'fixture-key-only-0', baseUrl: 'http://127.0.0.1:9/v1' });
      v.addKey({ provider: 'groq', name: 'Groq fixture', secret: 'gsk_fixture_only_0000000000000000000000' });
    `], { env, cwd: root });
    app = await _electron.launch({ executablePath: require('electron'), args: [process.env.IK_UI_APP_ROOT || root], env });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    const inSection = (label, text) => page.evaluate(([label, text]) => {
      const h = [...document.querySelectorAll('h2')].find(x => x.textContent.trim() === label);
      let el = h?.nextElementSibling; let found = false;
      while (el && el.tagName !== 'H2') { if (el.textContent.includes(text)) found = true; el = el.nextElementSibling; }
      return found;
    }, [label, text]);
    const until = async (fn, what) => { for (let n = 0; n < 100; n++) { if (await fn()) return; await page.waitForTimeout(100); } assert.fail(`timed out: ${what}`); };

    await page.locator('#nav [data-view="vault"]').click();
    await page.locator('.vault-tabs [data-goto="providers"]').click();
    await page.getByRole('heading', { name: 'Model providers' }).waitFor();
    assert.equal(await page.locator('[data-act="providerTab"]').count(), 0, 'Free Providers is one unified view without tab split');
    assert.equal(await inSection('Model providers', 'Groq'), true);

    // Default order is Recommended (curated picks first), with A-Z available via #provSort.
    assert.equal(await page.inputValue('#provSort'), 'recommended');
    const recNames = await page.locator('[data-provider-card] .name').evaluateAll(els => els.slice(0, 5).map(e => e.textContent.trim()));
    assert.deepEqual(recNames, ['Google AI Studio (Gemini)', 'Groq', 'Cerebras', 'SambaNova Cloud', 'OpenRouter']);
    await page.selectOption('#provSort', 'az');
    const azFirst = await page.locator('[data-provider-card] .name').first().textContent();
    assert.equal(azFirst?.trim(), 'Agnes AI');
    await page.selectOption('#provSort', 'recommended');

    // Every provider card uses the unified free-model-card layout without inventing $0 prices.
    const cardStats = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-provider-card]')];
      const cerebras = document.querySelector('[data-provider-card="cerebras"]');
      const groq = document.querySelector('[data-provider-card="groq"]');
      return {
        total: cards.length,
        allUnified: cards.every(c => c.classList.contains('free-model-card')),
        cerebrasHasDollarZero: cerebras?.textContent?.includes('$0 listed') ?? false,
        cerebrasHasPill: cerebras?.querySelector('.pill')?.textContent?.trim() ?? '',
        groqHasPill: groq?.querySelector('.pill')?.textContent?.trim() ?? ''
      };
    });
    assert.ok(cardStats.total > 20, 'all free providers are shown on the unified page');
    assert.equal(cardStats.allUnified, true, 'every provider card uses .free-model-card');
    assert.equal(cardStats.cerebrasHasDollarZero, false, 'non-catalog providers do not invent $0 listed');
    assert.equal(cardStats.cerebrasHasPill, 'Free API');
    assert.equal(cardStats.groqHasPill, 'in vault');

    // Saved providers can expand their live model IDs via models:list right inside the card.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('models:list');
      ipcMain.handle('models:list', async () => ({
        ok: true,
        data: [
          { id: 'llama-3.1-8b-instant', free: false, priceClass: 'free', listPrice: null, created: null, moderation: 'unknown' },
          { id: 'llama-3.3-70b-versatile', free: false, priceClass: 'cheap', listPrice: null, created: null, moderation: 'unknown' }
        ]
      }));
    });
    await page.locator('[data-provider-card="groq"] [data-act="provModels"]').click();
    await page.locator('[data-prov-models="groq"] .prov-model-row', { hasText: 'llama-3.3-70b-versatile' }).waitFor();
    await page.fill('#provModelQ-groq', '8b');
    assert.equal(await page.locator('[data-prov-models="groq"] .prov-model-row').count(), 1);
    assert.equal(await page.locator('[data-prov-models="groq"] .prov-model-row [data-copy="llama-3.1-8b-instant"]').count(), 1);
    await page.locator('[data-provider-card="groq"] [data-act="provModels"]').click();
    assert.equal(await page.locator('[data-prov-models="groq"]').count(), 0, 'Hide models collapses the inline drawer');

    // OpenRouter's live $0 model catalog is clearly labeled and loads into the same card grid.
    await page.locator('#openrouterCatalog').getByRole('heading', { name: 'OpenRouter live $0 model catalog' }).waitFor();
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('models:openrouterFree');
      ipcMain.handle('models:openrouterFree', async () => ({
        ok: true,
        data: [
          {
            id: 'vendor/alpha-free:free',
            name: 'Vendor Alpha Free',
            description: 'Synthetic catalog listing for UI verification.',
            contextLength: 65536,
            created: 1730000000,
            inputModalities: ['text'],
            outputModalities: ['text'],
            provider: 'Vendor',
            url: 'https://openrouter.ai/models/vendor/alpha-free:free'
          }
        ]
      }));
    });
    await page.locator('#openrouterCatalog [data-act="loadFreeModels"]').click();
    await page.locator('#openrouterCatalog .free-model-card', { hasText: 'Vendor Alpha Free' }).waitFor();
    assert.equal(await page.locator('#openrouterCatalog .free-model-card .pill').first().textContent(), '$0 listed');

    // Insert on a provider card opens Add key with that provider selected.
    await page.locator('[data-provider-card="groq"] [data-act="insert"]').click();
    await page.locator('#fProvider').waitFor();
    assert.equal(await page.inputValue('#fProvider'), 'groq');
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));

    // Narrow viewport wraps card actions cleanly without horizontal clipping.
    await page.setViewportSize({ width: 520, height: 840 });
    const noActionClip = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.free-model-card')].slice(0, 12);
      return cards.every(card => {
        const cr = card.getBoundingClientRect();
        const btns = [...card.querySelectorAll('.actions button')];
        return card.scrollWidth <= card.clientWidth + 1 && btns.every(b => {
          const br = b.getBoundingClientRect();
          return br.left >= cr.left - 1 && br.right <= cr.right + 1;
        });
      });
    });
    assert.equal(noActionClip, true, 'card actions wrap cleanly without clipping on narrow width');
    await page.setViewportSize({ width: 1280, height: 840 });

    // Most API providers are paid, so they appear once Free only is off.
    await page.locator('#provFree').uncheck();
    await page.getByRole('heading', { name: 'API providers' }).waitFor();
    await until(() => inSection('API providers', 'Vast.ai'), 'Vast.ai listed under API providers');
    assert.equal(await inSection('Model providers', 'Vast.ai'), false);
    assert.equal(await inSection('API providers', 'Groq'), false);

    // The Add-key dropdown groups the same way.
    await page.locator('#nav [data-view="vault"]').click();
    await page.locator('[data-act="add"]').first().click();
    await page.locator('#fProvider').waitFor();
    const groups = await page.locator('#fProvider').evaluate(sel => [...sel.querySelectorAll('optgroup')].map(g => g.label));
    assert.deepEqual(groups, ['Model providers', 'API providers']);
    const vastGroup = await page.locator('#fProvider').evaluate(sel => sel.querySelector('option[value="vast"]')?.parentElement?.label);
    const groqGroup = await page.locator('#fProvider').evaluate(sel => sel.querySelector('option[value="groq"]')?.parentElement?.label);
    assert.equal(vastGroup, 'API providers');
    assert.equal(groqGroup, 'Model providers');
    await page.locator('[data-provider-search-toggle="fProvider"]').click();
    await page.fill('#fProviderSearch', 'cloudflare');
    await page.locator('[data-provider-search-option="fProvider"][data-provider-value="cloudflare"]').click();
    assert.equal(await page.inputValue('#fProvider'), 'cloudflare', 'choosing a search result updates the original provider picker');
    assert.equal(await page.locator('[data-provider-search-menu="fProvider"]').isVisible(), false, 'search closes after selection');
    await page.keyboard.press('Escape');
  } finally {
    try { await app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
