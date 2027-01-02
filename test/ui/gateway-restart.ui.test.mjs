// Restarting the gateway in the real app, several times at once and during a reply that never ends.
// FAKE data, temp INFINITYKEYS_HOME, file keystore, its own userData, hidden window. Run: npm run test:ui
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { _electron } = require('playwright-core');

const PORT = 19631, PASS = 'default-pass-1';
let app, page, home, userData, provider, universalKey;
const ik = (channel, ...args) => page.evaluate(([c, a]) => window.ik.call(c, ...a), [channel, args]);

before(async () => {
  provider = http.createServer(async (req, res) => {
    for await (const _ of req);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const t = setInterval(() => res.write('data: {"choices":[{"delta":{"content":"on "}}]}\n\n'), 50); res.on('close', () => clearInterval(t));
  });
  await new Promise(r => provider.listen(0, '127.0.0.1', r));
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-home-')); userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ui-ud-'));
  const env = { ...process.env, IK_UI_BACKGROUND: '1', IK_DEMO_PORT: String(PORT), INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_NO_STARTUP_CHECK: '1', INFINITYKEYS_DRY_OPEN: '1', INFINITYKEYS_USER_DATA: userData };
  delete env.INFINITYKEYS_PROFILE;
  execFileSync('node', [path.join(root, 'test/ui/seed.mjs')], { env, stdio: 'ignore' });
  universalKey = execFileSync('node', ['--input-type=module', '-e', `const { Vault } = await import(${JSON.stringify(pathToFileURL(path.join(root, 'src/core/vault.js')).href)});
    const v = new Vault().init(); v.setChain([{ keyId: v.addKey({ name: 'endless', provider: 'custom', secret: 'fake-endless-0000000000', baseUrl: 'http://127.0.0.1:${provider.address().port}/v1' }).id, model: 'm' }]); process.stdout.write(v.getSettings().universalKey);`], { env, encoding: 'utf8' });
  app = await _electron.launch({ executablePath: require('electron'), args: [root, `--user-data-dir=${userData}`], env, timeout: 60000 });
  await app.evaluate(({ systemPreferences }) => { systemPreferences.canPromptTouchID = () => false; systemPreferences.promptTouchID = async () => { throw new Error('no Touch ID in tests'); }; });
  page = await app.firstWindow(); page.setDefaultTimeout(8000);
  await page.waitForSelector('#lockVeil h2', { timeout: 30000 });
  await ik('auth:passcode', PASS); await page.click('#lockVeil [data-act="unlock"]'); await page.waitForSelector('#lockVeil', { state: 'detached' });
});
after(async () => { try { await app?.close(); } catch {} provider?.closeAllConnections(); provider?.close(); fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(userData, { recursive: true, force: true }); });

test('five restarts at once, during a reply: the gateway comes back on its port and answers', async () => {
  for (let round = 0; round < 3; round++) {
    const reply = await fetch(`http://127.0.0.1:${PORT}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${universalKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'auto', stream: true, messages: [{ role: 'user', content: 'x' }] }) });
    assert.equal(reply.status, 200); const over = reply.text().then(() => 'ended', () => 'cut off');
    const t = Date.now();
    await Promise.race([Promise.all(Array.from({ length: 5 }, () => ik('gateway:restart'))), new Promise((_, no) => setTimeout(() => no(new Error('the restarts never finished')), 10_000).unref())]);
    assert.ok(Date.now() - t < 6000, `${Date.now() - t} ms`); assert.equal(await over, 'cut off');
    const { gateway } = await ik('state:get');
    assert.deepEqual([gateway.running, gateway.port, gateway.error], [true, PORT, null], `round ${round + 1}`);
    assert.equal((await fetch(`http://127.0.0.1:${PORT}/health`)).status, 200);
  }
});
