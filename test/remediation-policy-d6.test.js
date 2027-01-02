// Synthetic offline regressions for Wave 4A Decision #6: never send a credential to an unconfirmed destination.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tempHome } from './helpers.js';
import { providersCacheFile } from '../src/core/paths.js';
import * as providers from '../src/core/providers.js';
import { Vault } from '../src/core/vault.js';
import * as checker from '../src/core/checker.js';
import { createGateway } from '../src/core/gateway.js';
import * as importer from '../src/core/importer.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'src/mcp/server.js');
const NEEDS_CONFIRM = 'Not checked: confirm this key’s destination before sending the credential.';

async function withTempHome(fn) {
  const prevHome = process.env.INFINITYKEYS_HOME;
  const prevStore = process.env.INFINITYKEYS_KEYSTORE;
  const home = tempHome();
  try { return await fn(home); }
  finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

const okResponse = (body = '{}') => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });

test('decision 6a: isBundledTrustedProvider accepts bundled ids only, and keyDestinationConfirmed keeps legacy keys compatible', async () => {
  await withTempHome(async () => {
    fs.writeFileSync(providersCacheFile(), JSON.stringify({ version: '2099-01-01', providers: [
      { id: 'feedonly', name: 'Feed Only', openaiBaseUrl: 'https://feed.example/v1', check: { method: 'GET', url: 'https://feed.example/v1/models', auth: 'bearer' } }
    ] }));
    providers.loadProviders();
    const feed = providers.getProvider('feedonly');
    assert.equal(feed?.unconfirmed, true);

    assert.equal(providers.isBundledTrustedProvider('openai'), true);
    assert.equal(providers.isBundledTrustedProvider('groq'), true);
    assert.equal(providers.isBundledTrustedProvider('custom'), false);
    assert.equal(providers.isBundledTrustedProvider('feedonly'), false);
    assert.equal(providers.isBundledTrustedProvider(''), false);
    assert.equal(providers.isBundledTrustedProvider(null), false);

    assert.equal(providers.keyDestinationConfirmed(null), false);
    assert.equal(providers.keyDestinationConfirmed({ provider: 'groq' }), true, 'legacy omitted flag stays compatible');
    assert.equal(providers.keyDestinationConfirmed({ provider: 'groq', destinationConfirmed: true }), true);
    assert.equal(providers.keyDestinationConfirmed({ provider: 'groq', destinationConfirmed: false }), false);
    assert.equal(providers.keyDestinationConfirmed({ provider: 'feedonly' }, feed), false, 'unconfirmed feed provider without a user base URL');
    assert.equal(providers.keyDestinationConfirmed({ provider: 'feedonly', baseUrl: 'https://user.example/v1' }, feed), true);
  });
});

test('decision 6b: unconfirmed keys send nothing until confirmKeyDestination, then checks proceed', async () => {
  await withTempHome(async () => {
    const v = new Vault().init();
    const added = v.addKey({ name: 'inferred', provider: 'custom', secret: 'vck_fakeDestination000000000', baseUrl: 'https://llm.example.test/v1',
      destinationConfirmed: false, destinationSource: 'inferred' });
    assert.equal(added.destinationConfirmed, false);
    assert.equal(added.destinationSource, 'inferred');
    const calls = [];
    const fetchImpl = async (url) => { calls.push(String(url)); return okResponse(); };
    const record = v.getKey(added.id);

    const direct = await checker.checkKey(record, { fetchImpl });
    assert.equal(calls.length, 0, 'checkKey sends zero requests');
    assert.equal(direct.state, 'unchecked');
    assert.equal(direct.httpStatus, null);
    assert.equal(direct.latencyMs, null);
    assert.equal(direct.needsDestinationConfirm, true);
    assert.equal(direct.message, NEEDS_CONFIRM);
    assert.ok(direct.checkedAt);

    const one = await checker.checkOne(v, added.id, { fetchImpl });
    assert.equal(calls.length, 0, 'checkOne does not probe or discover');
    assert.equal(one.state, 'unchecked');
    assert.equal(one.needsDestinationConfirm, true);
    assert.equal(one.message, NEEDS_CONFIRM);
    assert.equal(v.getKey(added.id).check, null, 'no discovered health check was saved');

    const confirmed = v.confirmKeyDestination(added.id);
    assert.equal(confirmed.destinationConfirmed, true);
    assert.equal(confirmed.destinationSource, 'user');
    assert.ok(confirmed.updatedAt);

    const after = await checker.checkOne(v, added.id, { fetchImpl });
    assert.ok(calls.length > 0, 'a confirmed key is checked normally');
    assert.equal(after.state, 'valid');

    const other = v.addKey({ name: 'patchable', provider: 'groq', secret: 'gsk_fakePatchDestination0000000000' });
    const ignored = v.updateKey(other.id, { destinationConfirmed: 'yes', destinationSource: 'somewhere' });
    assert.equal(ignored.destinationConfirmed, undefined);
    assert.equal(ignored.destinationSource, undefined);
    const patched = v.updateKey(other.id, { destinationConfirmed: false, destinationSource: 'inferred' });
    assert.equal(patched.destinationConfirmed, false);
    assert.equal(patched.destinationSource, 'inferred');
  });
});

test('decision 6c: a key on an unconfirmed feed provider with no base URL sends zero requests', async () => {
  await withTempHome(async () => {
    fs.writeFileSync(providersCacheFile(), JSON.stringify({ version: '2099-01-01', providers: [
      { id: 'feedcheck', name: 'Feed Check', openaiBaseUrl: 'https://feed.example/v1', check: { method: 'GET', url: 'https://feed.example/v1/models', auth: 'bearer' } }
    ] }));
    providers.loadProviders();
    const provider = providers.getProvider('feedcheck');
    assert.equal(provider?.unconfirmed, true);
    assert.equal(provider?.check, undefined);
    assert.equal(provider?.openaiBaseUrl, undefined);

    const v = new Vault().init();
    const added = v.addKey({ name: 'feed key', provider: 'feedcheck', secret: 'fake-feed-key-000000000' });
    let calls = 0;
    const fetchImpl = async () => { calls++; return okResponse(); };
    const direct = await checker.checkKey(v.getKey(added.id), { fetchImpl });
    assert.equal(calls, 0);
    assert.equal(direct.state, 'unchecked');
    assert.equal(direct.needsDestinationConfirm, true);
    assert.equal(direct.message, NEEDS_CONFIRM);

    const one = await checker.checkOne(v, added.id, { fetchImpl });
    assert.equal(calls, 0);
    assert.equal(one.needsDestinationConfirm, true);
    assert.equal(one.message, NEEDS_CONFIRM);
  });
});

test('decision 6d: gateway refuses an unconfirmed key and routes it after confirmation', async () => {
  await withTempHome(async () => {
    const v = new Vault().init();
    const added = v.addKey({ name: 'gateway key', provider: 'groq', secret: 'gsk_fakeGatewayDestination000000000', baseUrl: 'https://api.groq.example/v1',
      destinationConfirmed: false, destinationSource: 'inferred' });
    v.setChain([{ keyId: added.id, model: '' }]);
    const calls = [];
    const fetchImpl = async (url) => {
      calls.push(String(url));
      return okResponse(JSON.stringify({ id: 'chatcmpl-test', object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
    };
    const gw = createGateway({ vault: v, fetchImpl });
    const port = await gw.start(0);
    try {
      const ask = () => fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: 'POST', headers: { Authorization: `Bearer ${v.getSettings().universalKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'llama-3.1-8b-instant', messages: [{ role: 'user', content: 'hi' }] })
      });
      const refused = await ask();
      assert.notEqual(refused.status, 200);
      await refused.text();
      assert.equal(calls.length, 0, 'unconfirmed key never reaches upstream fetch');

      v.confirmKeyDestination(added.id);
      const allowed = await ask();
      assert.equal(allowed.status, 200);
      assert.equal((await allowed.json()).choices[0].message.content, 'ok');
      assert.equal(calls.length, 1);
      assert.match(calls[0], /api\.groq\.example\/v1\/chat\/completions$/);
    } finally { await gw.stop(); }
  });
});

test('decision 6e: extracted import candidates carry providerInferred and public candidates preserve it', async () => {
  await withTempHome(async () => {
    const found = importer.extractFromText('GROQ_API_KEY=gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD\n', '.env');
    const groq = found.find(c => c.provider === 'groq');
    assert.ok(groq);
    assert.equal(groq.providerInferred, true);
    assert.ok(found.every(c => c.providerInferred === true));
    const pub = importer.publicCandidate(groq);
    assert.equal(pub.providerInferred, true);
    assert.equal('value' in pub, false);
    assert.equal(importer.publicCandidate({ kind: 'key', provider: 'groq', providerInferred: 0 }).providerInferred, false);
  });
});

test('decision 6f: MCP add_key and imports mark inferred destinations unconfirmed and bundled explicit providers confirmed', async () => {
  const source = fs.readFileSync(serverPath, 'utf8');
  assert.match(source, /isBundledTrustedProvider/);
  assert.match(source, /const inferred = !provider;/);
  assert.match(source, /const confirmed = !inferred && isBundledTrustedProvider\(p\);/);
  assert.match(source, /destinationConfirmed: confirmed, destinationSource: inferred \? 'inferred' : confirmed \? 'bundled' : 'user'/);
  assert.match(source, /Destination: \$\{confirmed \?/);
  assert.match(source, /UNCONFIRMED/);
  assert.match(source, /c\.providerInferred !== false \? \{ destinationConfirmed: false, destinationSource: 'inferred' \}/);

  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  const home = tempHome();
  const preload = path.join(home, 'synthetic-fetch.mjs');
  fs.writeFileSync(preload, "globalThis.fetch = async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });\n");
  let client;
  try {
    new Vault().init().updateSettings({ agentWriteAccess: 'on' });
    client = new Client({ name: 'd6-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
      env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file',
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ? `${process.env.NODE_OPTIONS} ` : ''}--import ${pathToFileURL(preload).href}` } }));
    const call = async (name, args = {}) => client.callTool({ name, arguments: args });
    const json = async (name, args) => JSON.parse((await call(name, args)).content[0].text);

    const omitted = await json('add_key', { secret: 'gsk_fakeD6InferredAddKey000000000000', name: 'd6-inferred' });
    assert.equal(omitted.needsDestinationConfirm, true);
    assert.equal(omitted.added.provider, 'groq');
    assert.equal(omitted.status.state, 'unchecked');
    let saved = new Vault().read().keys.find(k => k.name === 'd6-inferred');
    assert.equal(saved.destinationConfirmed, false);
    assert.equal(saved.destinationSource, 'inferred');

    const explicit = await json('add_key', { secret: 'gsk_fakeD6BundledAddKey0000000000000', name: 'd6-bundled', provider: 'groq' });
    assert.equal(explicit.needsDestinationConfirm, false);
    assert.equal(explicit.status.state, 'valid');
    saved = new Vault().read().keys.find(k => k.name === 'd6-bundled');
    assert.equal(saved.destinationConfirmed, true);
    assert.equal(saved.destinationSource, 'bundled');

    const imported = await json('import_keys_from_text', { text: 'GROQ_API_KEY=gsk_fakeD6ImportedKey0000000000000000\n', filename: 'd6.env', dryRun: false });
    assert.equal(imported.added.length, 1);
    assert.equal(imported.added[0].state, 'unchecked');
    saved = new Vault().read().keys.find(k => k.name === 'GROQ_API_KEY');
    assert.ok(saved);
    assert.equal(saved.provider, 'groq');
    assert.equal(saved.destinationConfirmed, false);
    assert.equal(saved.destinationSource, 'inferred');

    const checked = await json('check_key', { key: saved.id });
    assert.equal(checked.state, 'unchecked');
  } finally {
    try { await client?.close(); } catch {}
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
