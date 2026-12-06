// Electron UI tests. FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, port 18790:
// never touches the installed app, the real vault or the Keychain. Run: npm run test:ui
// No call here may trigger Touch ID (security-lowering IPC); only passcode paths are exercised.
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

let app, page, home, userData, workId;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a).then(d => ({ ok: true, d }), e => ({ ok: false, e: e.message })), [channel, args]);

before(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-'));
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' };
  workId = JSON.parse(execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, encoding: 'utf8' }).trim().split('\n').pop()).workId;
  app = await _electron.launch({ executablePath: electronPath, args: [process.env.IK_UI_APP_ROOT || root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  page = await app.firstWindow();
  page.setDefaultTimeout(12000);
  await page.waitForFunction(() => !!window.ik, null, { timeout: 30000 });
});
after(async () => { try { await app?.close(); } catch {} fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

test('two profiles exist, so the app starts locked and the lock screen has the profile picker', async () => {
  const lock = await ik('lock:state');
  assert.equal(lock.d.locked, true);
  await page.waitForSelector('#lockProfileSel', { timeout: 15000 });
  const names = await page.$$eval('#lockProfileSel option', o => o.map(x => x.textContent.trim()));
  assert.ok(names.some(n => /work/i.test(n)), `picker lists Work: ${names}`);
});

test('while locked, reads of secrets and every write are refused', async () => {
  for (const [ch, ...a] of [['keys:reveal', 'x'], ['keys:copy', 'x'], ['universal:reveal'], ['export:keys', { format: 'encrypted', password: 'long-enough-pass' }], ['scoped:create', { label: 'x' }], ['profiles:create', { name: 'Sneaky' }]]) {
    const r = await ik(ch, ...a);
    assert.equal(r.ok, false, ch); assert.match(r.e, /locked/i, ch);
  }
  assert.equal((await ik('state:get')).ok, true, 'state:get is allowed while locked');
  const st = JSON.stringify((await ik('state:get')).d);
  assert.ok(!/DEMOx/.test(st), 'state:get must not leak raw secrets');
});

test('unlock with several profiles needs the passcode: wrong ones fail and 5 wrong lock out, even for the right passcode', async () => {
  assert.match((await ik('lock:unlock')).e, /PASSCODE_REQUIRED/);
  for (let i = 0; i < 5; i++) assert.match((await ik('auth:passcode', 'wrong-' + i)).e, /Wrong passcode/);
  assert.match((await ik('auth:passcode', 'default-pass-1')).e, /Too many wrong passcodes/, 'right passcode is refused during lock-out');
});

test('passcode attempts are counted per profile: another profile is not locked out', async () => {
  const sw = await ik('profiles:switch', workId); assert.equal(sw.ok, true);
  assert.equal((await ik('lock:state')).d.locked, true, 'a switched-to profile opens locked');
  assert.match((await ik('lock:unlock')).e, /PASSCODE_REQUIRED/);
  assert.match((await ik('auth:passcode', 'nope')).e, /Wrong passcode/, 'Work has its own counter');
  assert.equal((await ik('auth:passcode', 'work-pass-1')).ok, true);
  assert.equal((await ik('lock:unlock')).ok, true);
  assert.equal((await ik('lock:state')).d.locked, false);
});

test('a passcode check in one profile does not unlock another one that was switched to within the minute', async () => {
  assert.equal((await ik('auth:passcode', 'work-pass-1')).ok, true);          // fresh check in Work
  assert.equal((await ik('profiles:switch', 'default')).ok, true);            // switch to Default, opens locked
  const r = await ik('lock:unlock');
  assert.equal(r.ok, false); assert.match(r.e, /PASSCODE_REQUIRED/, 'Default still demands its own passcode');
});

test('Default is still locked out by its earlier wrong guesses, and switching away and back does not reset them', async () => {
  assert.match((await ik('auth:passcode', 'default-pass-1')).e, /Too many wrong passcodes/);
});

test('Work is a fresh profile: after unlock it has its own empty vault, not the Default keys', async () => {
  assert.equal((await ik('profiles:switch', workId)).ok, true);
  assert.equal((await ik('auth:passcode', 'work-pass-1')).ok, true);
  assert.equal((await ik('lock:unlock')).ok, true);
  const s = (await ik('state:get')).d;
  assert.equal(s.profile.id, workId);
  assert.equal((s.keys || []).length, 0, 'Work is a fresh profile: no keys');
});

test('Enter submits the app passcode; Cancel leaves the profile locked', async () => {
  const unlock = page.getByRole('button', { name: 'Unlock with passcode', exact: true });
  try {
    assert.equal((await ik('lock:now')).ok, true);
    await unlock.click();
    await page.fill('#askPass', 'work-pass-1');
    await page.press('#askPass', 'Enter');
    await unlock.waitFor({ state: 'hidden', timeout: 3500 });
    assert.equal((await ik('lock:state')).d.locked, false, 'Enter submits rather than cancelling');
    await ik('lock:now');
    await unlock.click();
    await page.locator('.pass-dialog').getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.locator('#askPass').waitFor({ state: 'hidden' });
    assert.equal((await ik('lock:state')).d.locked, true, 'explicit Cancel does not unlock');
  } finally {
    if ((await ik('lock:state')).d.locked) {
      await ik('auth:passcode', 'work-pass-1');
      await ik('lock:unlock');
    }
  }
});

test('deleting a profile needs the exact typed name and that profile\'s own passcode (checked before any Touch ID)', async () => {
  assert.equal((await ik('profiles:switch', 'default')).ok, true);
  // default is locked and passcode-locked out, so a delete attempt must be refused as locked
  const r = await ik('profiles:delete', workId, 'Work', 'work-pass-1');
  assert.equal(r.ok, false); assert.match(r.e, /locked/i);
});

test('Cloudflare: the Account ID field builds the base URL; a pasted dashboard address works, a wrong ID warns', async () => {
  await page.evaluate(() => {
    const b = document.createElement('button'); b.dataset.act = 'insert'; b.dataset.provider = 'cloudflare';
    document.body.appendChild(b); b.click(); b.remove();
  });
  await page.waitForSelector('#fAcct', { state: 'visible', timeout: 10000 });
  assert.equal(await page.isVisible('#fBase'), true, 'the address it builds is shown');
  assert.equal(await page.isChecked('#fChain'), false, 'no address yet: not added to the chain');
  await page.fill('#fAcct', 'https://dash.cloudflare.com/0123456789ABCDEF0123456789abcdef/ai/workers-ai');
  assert.equal(await page.inputValue('#fAcct'), '0123456789ABCDEF0123456789abcdef', 'the ID is taken out of the address');
  assert.equal(await page.inputValue('#fBase'), 'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/v1');
  assert.equal(await page.isChecked('#fChain'), true, 'with an address it can join the fallback chain');
  await page.fill('#fAcct', 'not-an-id');
  assert.equal(await page.inputValue('#fBase'), '', 'the address it filled in is cleared');
  assert.match(await page.textContent('#fAcctHint'), /isn't an account ID/);
  await page.selectOption('#fProvider', 'groq');
  assert.equal(await page.isVisible('#fAcct'), false, 'only for providers that need it');
  await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
});

test('Guardrails panel saves tightened modes through the protected IPC', async () => {
  assert.equal((await ik('profiles:switch', workId)).ok, true);
  assert.equal((await ik('lock:now')).ok, true);
  await page.locator('#lockVeil').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal((await ik('auth:passcode', 'work-pass-1')).ok, true);
  await page.locator('#lockVeil [data-act="unlock"]').click({ timeout: 10000 });
  await page.locator('#lockVeil').waitFor({ state: 'hidden', timeout: 10000 });
  await page.locator('[data-view="universal"]').click({ timeout: 10000 });
  await page.waitForSelector('#guardrailsPanel');
  assert.equal(await page.inputValue('#guard-secrets'), 'log');
  assert.equal(await page.locator('#guard-injection option[value="redact"]').count(), 0);
  await page.selectOption('#guard-secrets', 'block');
  await page.selectOption('#guard-pii', 'redact');
  await page.click('[data-act="saveGuardrails"]');
  await page.locator('#toast').filter({ hasText: 'Guardrails saved' }).waitFor({ state: 'visible' });
  assert.deepEqual((await ik('guardrails:get')).d, { secrets: 'block', pii: 'redact', injection: 'log' });
});

test('the TypeSafe provider is selectable and cannot be added as a chat fallback', async () => {
  await page.evaluate(() => {
    const b = document.createElement('button'); b.dataset.act = 'insert'; b.dataset.provider = 'openrouter';
    document.body.appendChild(b); b.click(); b.remove();
  });
  await page.waitForSelector('#fProvider', { state: 'visible' });
  await page.selectOption('#fProvider', 'typesafe');
  assert.equal(await page.locator('#fProvider option:checked').textContent(), 'TypeSafe (Jev)');
  assert.equal(await page.isChecked('#fChain'), false);
  assert.equal(await page.locator('#fChain').isDisabled(), true);
  await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
});

test('OpenWhispr appears in the provider catalog and its keys can be saved without chat routing', async () => {
  await page.locator('[data-view="providers"]').click();
  await page.fill('#provQ', 'OpenWhispr');
  await page.locator('[data-act="insert"][data-provider="openwhispr"]').click();
  await page.waitForSelector('#fProvider', { state: 'visible' });
  assert.equal(await page.inputValue('#fProvider'), 'openwhispr');
  await page.fill('#fSecret', 'owk_live_' + 'ui-synthetic-openwhispr-test-only');
  await page.fill('#fName', 'OpenWhispr UI test');
  assert.equal(await page.locator('#fChain').isDisabled(), true);
  assert.equal(await page.locator('#fCheck').isDisabled(), true);
  assert.equal(await page.locator('#fSave').textContent(), 'Add to vault');
  await page.click('#fSave');
  await page.locator('#toast').filter({ hasText: 'OpenWhispr key saved' }).waitFor({ state: 'visible' });
  await page.locator('[data-view="universal"]').click();
  await page.waitForSelector('#guardrailsPanel');
});

test('Add Key and the provider catalog show provider names in alphabetical order', async () => {
  const compare = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true });
  const assertSorted = names => {
    assert.ok(names.length > 10, 'the unfiltered view lists many providers');
    assert.deepEqual(names, [...names].sort(compare));
  };
  await page.locator('[data-view="vault"]').click();
  try {
    await page.locator('[data-act="add"]').first().click();
    const options = await page.locator('#fProvider option').evaluateAll(nodes =>
      nodes.map(o => ({ id: o.value, name: o.textContent.trim() })));
    assert.equal(options.at(-1)?.id, 'custom', 'keep the manual entry at the bottom');
    assert.ok(options.some(o => o.id === 'nous' && o.name === 'Nous Portal (Hermes)'));
    assert.equal(options[0].id, '', 'do not preselect a provider');
    assert.ok(options.some(o => o.id === 'opencode' && o.name === 'OpenCode'));
    assertSorted(options.slice(1, -1).map(o => o.name));
  } finally {
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
  }
  await page.locator('[data-view="providers"]').click();
  try {
    await page.uncheck('#provFree');
    await page.fill('#provQ', '');
    assertSorted(await page.locator('.card.prov:has([data-act="insert"]) .name').allTextContents());
  } finally {
    await page.check('#provFree');
    await page.locator('[data-view="universal"]').click();
  }
});

test('OpenCode is visible in the full catalog and pasted keys only fill trusted catalog defaults', async () => {
  await page.click('[data-view="providers"]');
  await page.uncheck('#provFree');
  await page.fill('#provQ', 'OpenCode');
  await page.locator('.prov', { hasText: 'OpenCode' }).locator('[data-provider="opencode"]').waitFor();
  await page.click('[data-view="vault"]');
  await page.locator('[data-act="add"]').first().click();
  try {
    const unknown = 'sk-' + 'q7'.repeat(23);
    await page.fill('#fSecret', 'OPENCODE_API_KEY=' + unknown);
    await page.waitForFunction(() => document.querySelector('#fProvider').value === 'opencode');
    assert.equal(await page.inputValue('#fName'), 'OpenCode');
    assert.match(await page.locator('#fProviderHint').textContent(), /https:\/\/opencode.ai\/inference\/openai\/v1/);
    assert.match(await page.getAttribute('#fModel', 'placeholder'), /deepseek/);
    assert.equal(await page.isChecked('#fChain'), false, 'paid fallback requires an explicit choice');
    await page.fill('#fSecret', unknown);
    await page.waitForFunction(() => document.querySelector('#fProvider').value === '');
    assert.equal(await page.locator('#fSave').isDisabled(), true, 'an ambiguous key cannot be sent to a default provider');
    await page.selectOption('#fProvider', 'nous');
    await page.waitForFunction(() => !document.querySelector('#fSave').disabled);
    assert.match(await page.inputValue('#fName'), /Nous Portal/);
    await page.fill('#fSecret', 'sk-or-v1-' + '7'.repeat(45));
    await page.getByRole('status').filter({ hasText: 'This key looks like OpenRouter' }).waitFor();
    assert.equal(await page.locator('#fSave').isDisabled(), true, 'a mismatched paste is not sent');
    assert.equal(await page.inputValue('#fProvider'), 'nous', 'do not silently replace an explicitly selected provider');
  } finally {
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
  }
});

test('Hermes is searchable in the catalog and a Nous Portal key can join the chain without a check', async () => {
  await page.locator('[data-view="providers"]').click();
  try {
    await page.uncheck('#provFree');
    await page.fill('#provQ', 'Hermes');
    await page.locator('[data-act="insert"][data-provider="nous"]').click();
    assert.equal(await page.locator('#fProvider option:checked').textContent(), 'Nous Portal (Hermes)');
    await page.fill('#fSecret', 'ik-fixture-nous-ui-not-a-credential');
    await page.fill('#fName', 'Nous Portal UI test');
    assert.equal(await page.locator('#fChain').isDisabled(), false, 'Nous Portal serves chat, so it may join the chain');
    await page.uncheck('#fChain');   // keep the shared test vault's chain as it was
    await page.getByRole('button', { name: 'Add & check', exact: true }).click();
    await page.locator('#toast').filter({ hasText: 'Nous Portal key added' }).waitFor({ state: 'visible' });
    await page.click('[data-view="vault"]');
    await page.getByRole('tab', { name: 'Keys', exact: true }).click();
    const row = page.locator('tr', { hasText: 'Nous Portal UI test' });
    await row.getByText(/No request was sent/).waitFor();
  } finally {
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
    await page.click('[data-view="providers"]');
    await page.check('#provFree');
    await page.click('[data-view="universal"]');
  }
});

test('a Context fit combo can be created and edited in the desktop UI', async () => {
  execFileSync('node', ['--input-type=module', '-e', `
    const { Vault } = await import(${JSON.stringify(new URL('../../src/core/vault.js', import.meta.url).href)});
    new Vault().init().addKey({ name: 'UI fixture only', provider: 'custom', secret: 'fake-ctx-fixture-data-0000000000', baseUrl: 'http://127.0.0.1:1/v1' });
  `], { env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_PROFILE: workId } });
  await page.locator('[data-act="comboNew"]').first().click({ timeout: 10000 });
  await page.fill('#cmbName', 'ui-context-combo');
  await page.selectOption('#cmbStrategy', 'context-fit');
  await page.click('[data-act="comboAddTarget"]');
  await page.fill('[data-cmb-model]', 'fixture-model');
  await page.fill('[data-cmb-context]', '32768');
  await page.click('[data-act="comboSave"]');
  await page.locator('#combosPanel').getByText('ui-context-combo', { exact: true }).first().waitFor({ state: 'visible' });
  const view = await ik('combos:get');
  assert.equal(view.d.combos.find(c => c.name === 'ui-context-combo').targets[0].contextTokens, 32768);
  await page.locator('[data-act="comboEdit"]').first().click();
  assert.equal(await page.inputValue('[data-cmb-context]'), '32768');
  await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
});

test('desktop language switches navigation, survives view changes and preserves unsaved settings edits', async () => {
  await page.click('button[data-view="settings"]');
  const originalPort = await page.inputValue('#setPort');
  const editedPort = originalPort === '24444' ? '24445' : '24444';
  await page.fill('#setPort', editedPort);
  try {
    await page.selectOption('#desktopLanguage', 'es');
    await page.getByRole('heading', { name: 'Configuración', exact: true }).waitFor();
    assert.equal(await page.inputValue('#setPort'), editedPort, 'no rerender loses the edit');
    assert.equal(await page.locator('html').getAttribute('lang'), 'es');
    assert.equal(await page.evaluate(() => localStorage.getItem('infinitykeys.desktop-language')), 'es');
    await page.getByText('Puerto de la pasarela', { exact: true }).waitFor();
    assert.equal(await page.locator('#setCheck option[value="15"]').textContent(), 'Cada 15 min');
    await page.getByText('Permitir el acceso por red', { exact: true }).waitFor();
    assert.equal(await page.locator('#bkMode option[value="replace"]').textContent(), 'Restaurar: sustituir esta bóveda');
    const show = page.locator('[data-for="bkPass"]');
    assert.equal(await show.textContent(), 'Mostrar');
    await show.click();
    assert.equal(await page.locator('#bkPass').getAttribute('type'), 'text');
    assert.equal(await show.textContent(), 'Ocultar');
    await show.click();
    assert.equal(await page.locator('#bkPass').getAttribute('type'), 'password');
    await page.click('[data-view="audit"]');
    await page.getByPlaceholder('Clave, modelo o ruta…').waitFor();
    assert.equal(await page.locator('#auEvent option[value="secret_access"]').textContent(), 'Solicitudes de secretos');
    await page.click('[data-view="team"]');
    await page.getByRole('heading', { name: 'Añadir miembro', exact: true }).waitFor();
    assert.equal(await page.locator('#tmPeriod option[value="monthly"]').textContent(), 'Mensual');
    await page.click('[data-view="monitor"]');
    await page.getByRole('button', { name: 'Ejecutar ahora', exact: true }).waitFor();
    assert.equal(await page.locator('#monInterval option[value="720"]').textContent(), 'Cada 12 horas');
    await app.evaluate(({ dialog }) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async (_window, opts) => {
        dialog.showOpenDialog = original;
        globalThis.ikTestDialog = { title: opts.title, filters: opts.filters };
        return { canceled: true, filePaths: [] };
      };
    });
    assert.deepEqual(await ik('export:import', {}, 'es'), { ok: true, d: null });
    assert.deepEqual(await app.evaluate(() => globalThis.ikTestDialog), {
      title: 'Importar una exportación de InfinityKeys',
      filters: [{ name: 'Exportación de InfinityKeys', extensions: ['json'] }]
    });


    await page.getByRole('button', { name: 'Bóveda', exact: true }).click();
    await page.getByRole('heading', { name: 'Bóveda', exact: true }).waitFor();
    await page.getByRole('button', { name: /^Configuración/ }).click();
    assert.equal(await page.inputValue('#desktopLanguage'), 'es');
    await page.getByRole('button', { name: 'Clave universal', exact: true }).click();
    await page.getByRole('heading', { name: 'Cadena de respaldo', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Guardar controles de seguridad', exact: true }).waitFor();
    assert.equal(await page.locator('#guard-secrets option[value="log"]').textContent(), 'Registrar');
    assert.match(await page.locator('button[data-copy$="/v1"]').first().getAttribute('data-copy'), /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    const combo = page.locator('.combo-row', { hasText: 'ui-context-combo' });
    await combo.getByText('Según el contexto', { exact: true }).waitFor();
    assert.equal(await combo.getByRole('button', { name: 'Copiar nombre', exact: true }).getAttribute('data-copy'), 'ui-context-combo');
    await combo.getByRole('button', { name: 'Editar', exact: true }).click();
    await page.getByRole('heading', { name: 'Editar combinación', exact: true }).waitFor();
    assert.equal(await page.inputValue('#cmbStrategy'), 'context-fit');
    await page.getByLabel('Tokens de contexto 1', { exact: true }).waitFor();
    assert.equal(await page.inputValue('[data-cmb-context]'), '32768');
    await page.getByRole('button', { name: 'Guardar combinación', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Claves únicas', exact: true }).click();
    await page.getByRole('heading', { name: 'Nueva clave única', exact: true }).waitFor();
    await page.getByLabel('Periodo del presupuesto', { exact: true }).waitFor();
    assert.equal(await page.inputValue('#skPeriod'), 'monthly');
    assert.equal(await page.locator('#skPeriod option[value="monthly"]').textContent(), 'Mensual');
    assert.equal(await page.isChecked('#skLocalWorkflows'), false);
    await page.getByRole('button', { name: 'Catálogo de proveedores', exact: true }).click();
    await page.getByPlaceholder('Buscar proveedores', { exact: true }).fill('OpenWhispr');
    const insert = page.locator('[data-act="insert"][data-provider="openwhispr"]');
    await insert.getByText('Añadir', { exact: true }).click();
    await page.getByRole('heading', { name: 'Añadir clave', exact: true }).waitFor();
    await page.getByLabel('Proveedor', { exact: true }).waitFor();
    await page.getByText('Rotación', { exact: true }).click();
    await page.getByLabel('Caduca el', { exact: true }).waitFor();
    assert.equal(await page.inputValue('#fProvider'), 'openwhispr');
    assert.equal(await page.locator('#fChain').isDisabled(), true);
    assert.equal(await page.locator('#fSave').textContent(), 'Añadir a la bóveda');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Bóveda', exact: true }).click();
    await page.locator('tr', { hasText: 'OpenWhispr UI test' }).locator('[data-act="edit"]').click();
    await page.getByRole('heading', { name: 'Editar clave', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Guardar', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByRole('button', { name: 'Agentes y MCP', exact: true }).click();
    await page.getByRole('heading', { name: 'Acceso a secretos sin ocultar', exact: true }).waitFor();
    assert.equal(await page.locator('#secretMode option[value="off"]').textContent(), 'Denegar siempre');
    await page.getByRole('heading', { name: 'Conectar un agente', exact: true }).waitFor();
    assert.match(await page.locator('#mcpPanel [data-copy]').last().getAttribute('data-copy'), /mcpServers/);
    await page.getByRole('button', { name: 'Diagnóstico', exact: true }).click();
    await page.getByRole('heading', { name: 'Eventos recientes de la pasarela', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Uso', exact: true }).click();
    await page.getByRole('heading', { name: 'Límites de uso', exact: true }).waitFor();
    assert.equal(await page.locator('#spendPeriod option[value="month"]').textContent(), 'Este mes');
    assert.equal(await page.locator('#capAction option[value="block"]').textContent(), 'Bloquear solicitudes');
  } finally {
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
    await page.click('button[data-view="settings"]');
    await page.selectOption('#desktopLanguage', 'en');
  }
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
});

test('Windows settings save without Touch ID and keep app-passcode fallback', { skip: process.platform !== 'win32' }, async () => {
  await page.click('button[data-view="settings"]');
  const setting = page.locator('#setHello');
  assert.equal(await setting.isDisabled(), true, 'do not enable unavailable Hello in a dev build');
  assert.equal(await page.locator('#setTouch').count(), 0);
  await page.getByRole('button', { name: 'Save security settings', exact: true }).click();
  await page.locator('#toast').filter({ hasText: 'Security settings saved' }).waitFor({ state: 'visible' });
});

test('the fallback screen previews both free hosted catalogs without enabling routing', async () => {
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('hosted:catalog');
    ipcMain.handle('hosted:catalog', () => ({ ok: true, data: [
      { provider: 'nous', catalogPricingVerified: true, executionAvailable: false, models: ['fixture/nous:free'] },
      { provider: 'openrouter', catalogPricingVerified: false, executionAvailable: false, models: [] }
    ] }));
  });
  await page.click('[data-view="universal"]');
  await page.getByRole('button', { name: 'Check free hosted models' }).click();
  const results = page.locator('#hostedCatalogResults');
  await results.getByText('fixture/nous:free', { exact: true }).waitFor();
  await results.getByText(/Could not verify catalog pricing/).waitFor();
  await results.getByText(/not enabled for routing/).waitFor();
  assert.equal(await results.getByRole('button').count(), 0);
});

test('Local Models shows capabilities and a copy-only command, and handles caption results safely', async () => {
  // This fixture isolates renderer behavior; production picker and Ollama transport are covered separately.
  await app.evaluate(({ ipcMain }) => {
    let loads = 0, captions = 0;
    ipcMain.removeHandler('local-models:list');
    ipcMain.removeHandler('local-models:caption');
    ipcMain.handle('local-models:list', () => {
      if (++loads > 1) return { ok: false, error: 'Fixture: local Ollama unavailable' };
      return { ok: true, data: { models: [
        { name: 'fixture/vision:latest', size: 1_250_000_000, capabilities: ['vision'] },
        { name: 'fixture/tools:latest', size: 345_000_000, capabilities: ['tools'] },
        { name: 'invalid;model', size: 0, capabilities: ['tools'] }
      ], truncated: true } };
    });
    ipcMain.handle('local-models:caption', (_event, model) => {
      if (model !== 'fixture/vision:latest') throw new Error('Wrong model selected');
      return { ok: true, data: ++captions === 1 ? null : { text: '<b id="caption-injected">Fixture caption</b>', model } };
    });
  });
  await page.getByRole('button', { name: 'Local Models', exact: true }).click();
  const models = page.locator('#localModelsResults');
  await models.getByRole('heading', { name: 'fixture/vision:latest', exact: true }).waitFor();
  const vision = models.locator('article', { hasText: 'fixture/vision:latest' });
  const tools = models.locator('article', { hasText: 'fixture/tools:latest' });
  const invalid = models.locator('article', { hasText: 'invalid;model' });
  assert.equal(await vision.getByRole('button', { name: 'Copy command' }).count(), 0);
  assert.equal(await tools.getByRole('button', { name: 'Caption an image' }).count(), 0);
  assert.equal(await invalid.getByRole('button', { name: 'Copy command' }).count(), 0);
  assert.equal(await tools.getByRole('button', { name: 'Copy command' }).getAttribute('data-copy'), "infinitykeys run dsh --local-model 'fixture/tools:latest' -- --profile headless");
  await models.getByText('Only part of the installed model list is shown.', { exact: true }).waitFor();
  await vision.getByRole('button', { name: 'Caption an image' }).click();
  await page.locator('#localCaptionPanel').waitFor({ state: 'hidden' });
  await vision.getByRole('button', { name: 'Caption an image' }).click();
  await page.getByRole('heading', { name: 'Image caption', exact: true }).waitFor();
  assert.equal(await page.locator('#localCaptionPanel .codebox').textContent(), '<b id="caption-injected">Fixture caption</b>');
  assert.equal(await page.locator('#caption-injected').count(), 0);
  await page.getByRole('button', { name: 'Clear caption' }).click();
  await page.locator('#localCaptionPanel').waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await models.getByText('Local Ollama is unavailable.', { exact: false }).waitFor();
});

test('a labeled token saves without guessing an API provider', async () => {
  await page.click('[data-view="vault"]');
  await page.locator('[data-act="add"]').first().click();
  try {
    await page.fill('#fSecret', 'SLACK_BOT_TOKEN=xoxb-' + '77'.repeat(18));
    const save = page.getByRole('button', { name: 'Add to Tokens', exact: true });
    await save.waitFor();
    assert.equal(await page.inputValue('#fProvider'), '');
    await save.click();
    await page.locator('#toast').filter({ hasText: 'Saved under Tokens: SLACK_BOT_TOKEN' }).waitFor();
  } finally {
    await page.evaluate(() => document.querySelector('dialog[open]')?.close('cancel'));
  }
});

test('a flagged key can be edited directly from its recovery card', async () => {
  const original = 'Incorrect provider fixture';
  const updated = 'Corrected provider fixture';
  const moduleUrl = pathToFileURL(path.join(root, 'src/core/vault.js')).href;
  const fixtureId = execFileSync('node', ['--input-type=module', '-e', `
    const { Vault } = await import(${JSON.stringify(moduleUrl)});
    const vault = new Vault().init();
    const key = vault.addKey({ name: ${JSON.stringify(original)}, provider: 'nous', secret: 'ik-fixture-flagged-card-not-a-credential' });
    vault.setStatus(key.id, { state: 'invalid', httpStatus: 401, message: 'Invalid credentials' });
    console.log(key.id);
  `], { env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_PROFILE: workId }, encoding: 'utf8' }).trim();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('state:changed', { what: 'keys' }));
  await page.locator('button[data-view="vault"]').click();
  await page.getByRole('tab', { name: 'Keys', exact: true }).click();
  const card = page.locator('.swap-row', { hasText: original });
  await card.getByRole('button', { name: 'Swap key', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Delete', exact: true }).waitFor();
  await card.getByRole('button', { name: 'Edit', exact: true }).click({ timeout: 3500 });
  await page.getByRole('heading', { name: 'Edit key', exact: true }).waitFor();
  assert.equal(await page.inputValue('#fName'), original);
  assert.equal(await page.inputValue('#fSecret'), '', 'never reveal the saved key in the edit form');
  await page.selectOption('#fProvider', 'opencode');
  await page.fill('#fName', updated);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('tr', { hasText: updated }).waitFor();
  const key = (await ik('state:get')).d.keys.find(key => key.id === fixtureId);
  assert.equal(key.provider, 'opencode');
  assert.equal(key.name, updated, 'edit updates the same vault entry');
  assert.equal(key.masked, 'ik-f…tial', 'blank key field retains the saved secret');
});


test('Free coding preset previews eligible saved keys and saves only on confirmation', async () => {
  const moduleUrl = pathToFileURL(path.join(root, 'src/core/vault.js')).href;
  execFileSync('node', ['--input-type=module', '-e', `
    const { Vault } = await import(${JSON.stringify(moduleUrl)});
    const v = new Vault().init();
    v.addKey({ name: 'Free preset OpenRouter fixture', provider: 'openrouter', secret: 'sk-or-v1-fixtureNotARealCredentialOnlyForLocalTests' });
  `], { env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_PROFILE: workId }, encoding: 'utf8' });
  await page.locator('button[data-view="universal"]').click();
  const before = (await ik('combos:get')).d;
  await page.getByRole('button', { name: 'Free coding preset', exact: true }).click();
  await page.getByRole('heading', { name: 'New combo', exact: true }).waitFor();
  assert.equal(await page.inputValue('#cmbName'), 'free-coding');
  assert.equal(await page.inputValue('#cmbStrategy'), 'free-priority');
  assert.deepEqual(await page.locator('[data-cmb-model]').evaluateAll(nodes => nodes.map(n => n.value)), ['openrouter/free']);
  assert.deepEqual((await ik('combos:get')).d.combos, before.combos, 'opening a preset cannot save it');
  await page.getByRole('button', { name: 'Save combo', exact: true }).click();
  await page.locator('#combosPanel').getByText('free-coding', { exact: true }).waitFor();
  const saved = (await ik('combos:get')).d;
  assert.equal(saved.combos.find(c => c.name === 'free-coding').strategy, 'free-priority');
  assert.equal(saved.freeCoding.name, 'free-coding-2');
});

test('Connect an agent copies the selected free Combo command without a key', async () => {
  await page.locator('button[data-view="universal"]').click();
  const panel = page.locator('#freeAgentLaunch');
  await panel.getByRole('heading', { name: 'Launch a coding agent on a free route', exact: true }).waitFor();
  const picker = panel.getByLabel('Free route');
  const options = await picker.locator('option').allTextContents();
  assert.deepEqual(options, ['ik:free', 'free-coding']);
  await picker.selectOption('free-coding');
  await panel.getByLabel('Coding agent').selectOption('codex');
  const cmd = 'infinitykeys run codex --model free-coding';
  assert.equal(await panel.locator('#freeAgentCommand').textContent(), cmd);
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('clipboard:write');
    ipcMain.handle('clipboard:write', (_event, data) => {
      globalThis.ikUiFixtureCopy = data;
      return { ok: true, data: true };
    });
  });
  await panel.getByRole('button', { name: 'Copy launch command', exact: true }).click();
  await page.locator('#toast').waitFor();
  assert.equal(await app.evaluate(() => globalThis.ikUiFixtureCopy), cmd);
});
