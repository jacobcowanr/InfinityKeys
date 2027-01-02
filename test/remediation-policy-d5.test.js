// Synthetic offline regressions for Wave 4C Decision #5: scoped, revocable, expiring write grants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tempHome } from './helpers.js';
import { Vault, WRITE_ACTIONS, emptyVault } from '../src/core/vault.js';
import { securityLowering } from '../src/main/policy.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'src/mcp/server.js');
const DAY = 86_400_000;
const text = r => r?.content?.[0]?.text || '';

async function withTempHome(fn) {
  const prevHome = process.env.INFINITYKEYS_HOME, prevStore = process.env.INFINITYKEYS_KEYSTORE;
  const home = tempHome();
  try { return await fn(home); }
  finally {
    if (prevHome === undefined) delete process.env.INFINITYKEYS_HOME; else process.env.INFINITYKEYS_HOME = prevHome;
    if (prevStore === undefined) delete process.env.INFINITYKEYS_KEYSTORE; else process.env.INFINITYKEYS_KEYSTORE = prevStore;
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('decision 5a: createWriteGrant validates agent, action and expiry and stores a scoped active grant', async () => {
  assert.deepEqual(WRITE_ACTIONS, ['add_key', 'import_keys', 'set_chain', 'create_scoped_key', 'revoke_scoped_key', 'scan_folders', 'set_rotation', 'set_combo', 'change_cache']);
  assert.equal(WRITE_ACTIONS.includes('change_guardrails'), false);
  assert.equal(WRITE_ACTIONS.includes('*'), false);
  assert.deepEqual(emptyVault().writeGrants, []);
  await withTempHome(async () => {
    const v = new Vault().init();
    assert.deepEqual(v.read().writeGrants, [], 'legacy/empty vault backfills writeGrants');
    const now = Date.UTC(2027, 0, 1);
    const future = new Date(now + DAY).toISOString();
    assert.throws(() => v.createWriteGrant({ agent: '*', action: 'set_rotation', expiresAt: future }, now), /agent/i);
    assert.throws(() => v.createWriteGrant({ agent: 'mcp*', action: 'set_rotation', expiresAt: future }, now), /agent/i);
    assert.throws(() => v.createWriteGrant({ agent: '   ', action: 'set_rotation', expiresAt: future }, now), /agent/i);
    assert.throws(() => v.createWriteGrant({ agent: 'a'.repeat(81), action: 'set_rotation', expiresAt: future }, now), /agent/i);
    assert.throws(() => v.createWriteGrant({ agent: 7, action: 'set_rotation', expiresAt: future }, now), /agent/i);
    for (const action of ['*', 'change_guardrails', 'not_an_action', '', undefined]) {
      assert.throws(() => v.createWriteGrant({ agent: 'mcp', action, expiresAt: future }, now), /action|not allowed/i, String(action));
    }
    for (const expiresAt of [undefined, null, '', 'not a date', new Date(now).toISOString(), new Date(now - 1).toISOString(), new Date(now + 90 * DAY + 1).toISOString()]) {
      assert.throws(() => v.createWriteGrant({ agent: 'mcp', action: 'set_rotation', expiresAt }, now), /expiry|future|90/i, String(expiresAt));
    }

    const grant = v.createWriteGrant({ agent: '  mcp  ', action: 'set_rotation', expiresAt: new Date(now + 90 * DAY).toISOString(), note: 'n'.repeat(300) }, now);
    assert.match(grant.id, /^[0-9a-f-]{36}$/);
    assert.equal(grant.agent, 'mcp');
    assert.equal(grant.action, 'set_rotation');
    assert.equal(grant.note.length, 200);
    assert.equal(grant.createdAt, new Date(now).toISOString());
    assert.equal(grant.expiresAt, new Date(now + 90 * DAY).toISOString());
    assert.equal(grant.revokedAt, null);
    assert.equal(grant.lastUsedAt, null);
    assert.equal(grant.active, true);

    const listed = v.listWriteGrants({ nowMs: now + 1000 });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, grant.id);
    assert.equal(listed[0].active, true);
    assert.throws(() => v.revokeWriteGrant('missing'), /not found/i);
    const revoked = v.revokeWriteGrant(grant.id);
    assert.ok(revoked.revokedAt);
    assert.equal(revoked.active, false);
    assert.equal(v.listWriteGrants({ nowMs: now + 1000 })[0].active, false);
  });
});

test('decision 5b: matchWriteGrant requires exact active agent and action, and rejects revoked or expired grants', async () => {
  await withTempHome(async () => {
    const v = new Vault().init();
    const now = Date.UTC(2027, 0, 1);
    const future = new Date(now + DAY).toISOString();
    const g1 = v.createWriteGrant({ agent: 'mcp', action: 'set_rotation', expiresAt: future }, now);
    const g2 = v.createWriteGrant({ agent: 'cursor', action: 'set_rotation', expiresAt: future }, now);
    const g3 = v.createWriteGrant({ agent: 'mcp', action: 'add_key', expiresAt: future }, now);

    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: 'set_rotation' }, v.read(), now + 1000)?.id, g1.id);
    assert.equal(v.matchWriteGrant({ agent: ' MCP ', action: 'set_rotation' }, v.read(), now + 1000)?.id, g1.id, 'agent is case-insensitive');
    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: 'add_key' }, v.read(), now + 1000)?.id, g3.id);
    assert.equal(v.matchWriteGrant({ agent: 'cursor', action: 'set_rotation' }, v.read(), now + 1000)?.id, g2.id);
    assert.equal(v.matchWriteGrant({ agent: 'cursor', action: 'add_key' }, v.read(), now + 1000), null, 'no cross-agent match');
    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: 'scan_folders' }, v.read(), now + 1000), null, 'no cross-action match');
    assert.equal(v.matchWriteGrant({ agent: '*', action: 'set_rotation' }, v.read(), now + 1000), null, 'no wildcard agent');
    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: '*' }, v.read(), now + 1000), null, 'no wildcard action');

    const short = v.createWriteGrant({ agent: 'mcp', action: 'change_cache', expiresAt: new Date(now + 1000).toISOString() }, now);
    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: 'change_cache' }, v.read(), now + 999)?.id, short.id);
    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: 'change_cache' }, v.read(), now + 1000), null, 'expiry is exclusive');

    v.revokeWriteGrant(g1.id);
    assert.equal(v.matchWriteGrant({ agent: 'mcp', action: 'set_rotation' }, v.read(), now + 1000), null, 'revoked grant does not match');
    assert.equal(v.touchWriteGrant(g3.id), true);
    const touched = v.listWriteGrants({ nowMs: now + 1000 }).find(x => x.id === g3.id);
    assert.ok(touched.lastUsedAt);
    assert.equal(v.listWriteGrants({ includeInactive: false, nowMs: now + 2000 }).some(x => x.id === g1.id), false);
    assert.equal(v.listWriteGrants({ includeInactive: true, nowMs: now + 2000 }).some(x => x.id === g1.id), true);
  });
});

test('decision 5c: MCP stdio honors a scoped set_rotation grant, audits it, and refuses ungranted writes', async () => {
  await withTempHome(async home => {
    const v = new Vault().init();
    const key = v.addKey({ name: 'rotate-me', provider: 'groq', secret: 'gsk_fakeD5RotateKey00000000000000' });
    v.updateSettings({ gatewayPort: 1 });
    const grant = v.createWriteGrant({ agent: 'mcp', action: 'set_rotation', expiresAt: new Date(Date.now() + DAY).toISOString(), note: 'policy test' });
    let client;
    try {
      client = new Client({ name: 'd5-test', version: '1.0.0' });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath],
        env: { ...process.env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' } }));
      const call = (name, args = {}) => client.callTool({ name, arguments: args });
      const json = async (name, args) => JSON.parse(text(await call(name, args)));

      const rotated = await json('set_key_rotation', { key: 'rotate-me', rotateEveryDays: 30 });
      assert.equal(rotated.rotateEveryDays, 30);
      assert.equal(new Vault().read().keys.find(k => k.id === key.id).rotateEveryDays, 30);
      const used = new Vault().listWriteGrants({ nowMs: Date.now() }).find(g => g.id === grant.id);
      assert.ok(used.lastUsedAt, 'grant lastUsedAt is updated');

      const audit = await json('search_audit', { event: 'agent_write', limit: 20 });
      const entry = audit.find(e => e.action === 'set_rotation' && e.ok === true);
      assert.ok(entry, 'successful scoped write is audited');
      assert.equal(entry.reason, 'scoped write grant');
      assert.equal(entry.grantId, grant.id);
      assert.equal(entry.agent, 'mcp');

      const add = await call('add_key', { secret: 'gsk_fakeD5AddRefused00000000000000', name: 'no-grant' });
      assert.equal(add.isError, true, 'add_key has no grant and asks for approval');
      const guard = await call('configure_guardrails', { secrets: 'off' });
      assert.equal(guard.isError, true, 'change_guardrails is never allowed by a grant and always asks');
      assert.equal(new Vault().getSettings().guardrails.secrets, 'block');

      new Vault().revokeWriteGrant(grant.id);
      const again = await call('set_key_rotation', { key: 'rotate-me', rotateEveryDays: 60 });
      assert.equal(again.isError, true, 'revoked grant no longer permits set_rotation');
    } finally {
      try { await client?.close(); } catch {}
    }
  });
});

test('decision 5d: policy flags global broad write access and scoped grant creation', () => {
  assert.equal(securityLowering('settings:update', [{ agentWriteAccess: 'on' }], { agentWriteAccess: 'ask' }),
    'grant global broad write access (lets every agent change the vault without asking)');
  assert.equal(securityLowering('settings:update', [{ agentWriteAccess: 'on' }], { agentWriteAccess: 'on' }), null);
  assert.equal(securityLowering('writeGrants:create', [{}], {}), 'grant scoped expiring write access to an agent');
  assert.equal(securityLowering('writeGrants:revoke', ['id'], {}), null);
});

test('decision 5e: main IPC and renderer label global broad access as legacy with write grant wiring', () => {
  const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
  assert.match(main, /handle\('writeGrants:list', \(\) => vault\.listWriteGrants\(\)\)/);
  assert.match(main, /handle\('writeGrants:create', async input => \{ await requireUnlock\('grant scoped expiring write access'\); return vault\.createWriteGrant\(input \|\| \{\}\); \}\)/);
  assert.match(main, /handle\('writeGrants:revoke', async id => \{ await requireUnlock\('revoke scoped write access'\); return vault\.revokeWriteGrant\(String\(id \|\| ''\)\); \}\)/);
  assert.match(main, /handle\('keys:confirmDestination', async id => \{ await requireUnlock\('confirm a key destination'\); return vault\.confirmKeyDestination\(String\(id \|\| ''\)\); \}\)/);

  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  assert.match(app, /id="agentWriteMode"/);
  assert.match(app, /state\.settings\.agentWriteAccess === v/);
  assert.match(app, /'Ask before writes \(recommended\)'/);
  assert.match(app, /'Global broad access \(legacy — replace with scoped grants\)'/);
  assert.match(app, /if \(t\.id === 'agentWriteMode'\) \{ await safely\(\(\) => call\('settings:update', \{ agentWriteAccess: t\.value \}\), tr\(t\.value === 'on' \? 'Global broad write access enabled' : 'Agents must ask before writes'\)\); return refresh\(\); \}/);
  assert.match(app, /id="secretMode"/, 'secretMode remains untouched');
});
