import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { detectProvider, getProvider } from '../src/core/providers.js';
import { checkOne } from '../src/core/checker.js';
import { extractFromText } from '../src/core/importer.js';
import { Vault } from '../src/core/vault.js';
import { createGateway } from '../src/core/gateway.js';

const personal = 'owk_live_' + 'synthetic-vault-test-personal';
const workspace = 'ow_wks_live_' + 'synthetic-vault-test-workspace';

test('OpenWhispr personal and workspace keys are identified as separate from other services', () => {
  for (const key of [personal, workspace]) {
    assert.equal(detectProvider(key), 'openwhispr');
    assert.equal(extractFromText('OPENWHISPR_API_KEY=' + key)[0].provider, 'openwhispr');
  }
  assert.equal(detectProvider('owt_session_token'), null);
  assert.equal(getProvider('openwhispr').check, undefined);
  assert.equal(getProvider('openwhispr').openaiBaseUrl, undefined);
});

test('OpenWhispr keys save without network checks and cannot enter the fallback chain', async t => {
  const home = tempHome();
  const vault = new Vault().init();
  const provided = { baseUrl: 'https://example.invalid/v1', check: { url: 'https://example.invalid/check' } };
  const direct = vault.addKey({ provider: 'openwhispr', name: 'Work', secret: workspace, ...provided });
  const misplaced = vault.addKey({ provider: 'openrouter', name: 'Unsorted key', secret: personal, ...provided });
  let requests = 0;
  const fetchImpl = async () => { requests++; return Response.json({}); };
  const gw = createGateway({ vault, fetchImpl });
  await gw.start(0);
  t.after(async () => { await gw.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  for (const record of [direct, misplaced]) {
    const state = await checkOne(vault, record.id, { fetchImpl });
    assert.equal(state.state, 'unchecked');
    assert.match(state.message, /OpenWhispr.*No request was sent/);
  }
  assert.equal(vault.getKey(direct.id).secret, workspace);
  assert.equal(vault.getKey(direct.id).baseUrl, '');
  assert.equal(vault.getKey(direct.id).check, null);
  assert.deepEqual(vault.setChain([{ keyId: direct.id }, { keyId: misplaced.id }]), []);
  assert.deepEqual(vault.chainOptions(), []);
  vault.mutate(d => {
    d.chain.push({ keyId: misplaced.id, model: 'openrouter/free' });
    d.settings.combos = [{ name: 'old-combo', strategy: 'priority', targets: [{ keyId: misplaced.id, model: 'openrouter/free' }] }];
  }); // Older versions could persist this label.
  const protectedRoute = (model, prefix) => fetch(`http://127.0.0.1:${gw.port}${prefix}`, {
    method: 'POST', headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Fixture only.' }] })
  });
  for (const [model, prefix] of [['ik:free', '/v1/chat/completions'], ['old-combo', '/deepseek/v1/messages']]) {
    const denied = await protectedRoute(model, prefix);
    assert.equal(denied.ok, false);
    await denied.text();
  }
  const response = await fetch(`http://127.0.0.1:${gw.port}/v1/chat/completions`, { method: 'POST',
    headers: { Authorization: `Bearer ${vault.getSettings().universalKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'auto', messages: [{ role: 'user', content: 'Fixture only.' }] }) });
  assert.equal(response.ok, false);
  await response.text();
  assert.equal(requests, 0);
  vault.updateKey(misplaced.id, { provider: 'openwhispr' });
  assert.deepEqual(vault.getChain(), []);
  assert.equal(vault.getKey(misplaced.id).secret, personal);
});
