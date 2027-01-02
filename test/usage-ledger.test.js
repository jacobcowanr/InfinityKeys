// usage.json: what was spent, kept for budgets and caps. Quick to ask, shared between processes, and never lost to one bad file.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { tempHome, mockServer, assertMode } from './helpers.js';

const home = tempHome();
const u = await import('../src/core/usage.js');
const { usageFile } = await import('../src/core/paths.js');
const { Vault } = await import('../src/core/vault.js');
const one = (more = {}) => u.recordUsage({ keyId: 'k', provider: 'custom', model: 'm', agent: 'a', cost: 1, ok: true, ...more });
const onDisk = () => JSON.parse(fs.readFileSync(usageFile(), 'utf8'));
const diskCost = () => Object.values(onDisk().days).reduce((n, d) => n + d.total.cost, 0);
const usageJs = JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '..', 'src', 'core', 'usage.js')).href);
const elsewhere = code => { const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const u = await import(${usageJs}); ${code}`], { env: process.env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
beforeEach(() => { u.forgetUsage?.(); for (const f of fs.readdirSync(home)) if (f.startsWith('usage')) fs.rmSync(path.join(home, f)); });

test('a busy gateway reads and writes the file now and then, not on every request', t => {
  process.env.INFINITYKEYS_PROFILE = 'default'; t.after(() => { delete process.env.INFINITYKEYS_PROFILE; });   // no profile list to look for each time
  one();
  const real = { read: fs.readFileSync, rename: fs.renameSync }; let reads = 0, writes = 0;
  t.after(() => { Object.assign(fs, { readFileSync: real.read, renameSync: real.rename }); syncBuiltinESMExports(); });
  fs.readFileSync = (f, ...a) => { if (f === usageFile()) reads++; return real.read(f, ...a); };
  fs.renameSync = (a, b) => { if (b === usageFile()) writes++; return real.rename(a, b); };
  syncBuiltinESMExports();
  for (let i = 0; i < 50; i++) { u.capStatus({ dailyUsd: 1000 }); one(); u.spent({ agent: 'a' }, 'today'); }
  assert.ok(reads <= 2 && writes <= 2, `${reads} reads, ${writes} writes`);
  assert.equal(u.spent({}, 'today'), 51, 'and every request counts at once');
  assert.equal(u.capStatus({ dailyUsd: 51 }).global.state, 'over');
});

test('it is saved within a few seconds, and when the program ends', async () => {
  one(); one();
  await new Promise(r => setTimeout(r, 2600));
  assert.equal(diskCost(), 2);
  assertMode(usageFile(), 0o600);
  elsewhere(`for (let i = 0; i < 3; i++) u.recordUsage({ keyId: 'k', provider: 'custom', agent: 'a', cost: 1, ok: true });`);
  assert.equal(diskCost(), 5);
});

test('the app, the command line and the MCP server see and keep each other\'s requests', () => {
  one(); one();                                        // the second one is not saved yet
  elsewhere(`u.recordUsage({ keyId: 'k', provider: 'custom', agent: 'b', cost: 10, ok: true });`);
  assert.equal(u.spent({}, 'today'), 12);
  one(); u.saveUsage();
  assert.equal(diskCost(), 13);
  assert.equal(elsewhere(`console.log(u.spent({}, 'today'));`), '13');
});

test('the command-line gateway saves when it is stopped', { skip: process.platform === 'win32' ? 'no such signal on Windows' : false }, async () => {
  const provider = await mockServer(() => ({ body: { model: 'm', choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 5, completion_tokens: 5 } } }));
  const vault = new Vault().init(); const port = 19741;
  const key = vault.addKey({ name: 'A', provider: 'custom', secret: 'fake-cli-key-0000000000', baseUrl: provider.url });
  vault.setChain([{ keyId: key.id, model: 'm' }]); vault.updateSettings({ gatewayPort: port });
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js'), 'gateway'], { env: process.env, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise(r => child.stdout.once('data', r));
  for (let i = 0; i < 3; i++) await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${vault.getSettings().universalKey}` }, body: '{"messages":[{"role":"user","content":"hi"}]}' }).then(r => r.text());
  await new Promise(r => setTimeout(r, 100));          // the last one is recorded just after its reply
  const gone = new Promise(r => child.once('exit', r)); child.kill('SIGTERM'); await gone; await provider.close();
  assert.deepEqual(Object.values(onDisk().days).map(d => [d.total.requests, d.total.errors]), [[3, 0]]);
});

test('a damaged file is put back from the last good copy, kept aside, and reported', () => {
  for (let i = 0; i < 10; i++) one();
  u.saveUsage();
  const cut = fs.readFileSync(usageFile(), 'utf8').slice(0, -20);
  fs.writeFileSync(usageFile(), cut);
  // A program that has just started has nothing in memory.
  const said = JSON.parse(elsewhere(`let told; u.onUsageRepair(x => { told = x; });
    u.recordUsage({ keyId: 'k', provider: 'custom', agent: 'a', cost: 1, ok: true });
    console.log(JSON.stringify({ all: u.spent({}, 'all'), told, summary: u.usageSummary('today').repaired }));`));
  assert.ok(said.all >= 2, `spending starts from the copy, not from nothing: ${said.all}`);
  assert.equal(said.told.from, 'copy'); assert.ok(Date.parse(said.told.copyAt));
  assert.deepEqual(said.summary, said.told, 'the Usage page can say so later');
  assert.equal(fs.readFileSync(path.join(home, said.told.kept), 'utf8'), cut, 'nothing is thrown away');
  assertMode(path.join(home, said.told.kept), 0o600);
  // This process still knows all ten and did not see the repair.
  assert.ok(u.spent({}, 'all') >= 2);
});

test('the program that wrote the file loses nothing when it is damaged under it', () => {
  for (let i = 0; i < 10; i++) one();
  fs.writeFileSync(usageFile(), '{"days":{"20');
  one();
  assert.equal(u.spent({}, 'all'), 11); u.saveUsage();
  assert.equal(diskCost(), 11);
});

test('without a good copy it starts again, and says so', () => {
  fs.writeFileSync(usageFile(), 'not json');
  assert.equal(u.spent({}, 'all'), 0);
  assert.equal(u.usageSummary('all').repaired.from, null);
});

test('a budget for the whole life of a key does not forget spending older than the kept days', () => {
  for (let i = 0; i < 405; i++) one({ at: new Date(Date.now() - (405 - i) * 86_400_000).toISOString(), cost: 0.01 });
  one({ cost: 0.01 });
  assert.ok(Object.keys(u.readLedger().days).length <= 400);
  assert.equal(Number(u.spent({ agent: 'a' }, 'all').toFixed(2)), 4.06);
});

test('a file from before lifetime totals still counts its days', () => {
  const day = { requests: 1, cost: 2 };
  fs.writeFileSync(usageFile(), JSON.stringify({ days: { '2026-01-01': { total: day, byKey: {}, byProvider: {}, byModel: {}, byAgent: { a: day } } } }));
  assert.equal(u.spent({ agent: 'a' }, 'all'), 2);
});

test('erasing the history also erases what was not saved yet, and every copy', async () => {
  one(); one();
  fs.writeFileSync(path.join(home, 'usage.damaged-2026.json'), '{}');
  const { removeAllData, CONFIRM_PHRASE } = await import('../src/core/wipe.js');
  removeAllData(new Vault().init(), { confirm: CONFIRM_PHRASE, keepSafetyCopy: false, history: true });
  u.saveUsage();
  assert.equal(u.spent({}, 'all'), 0);
  assert.deepEqual(fs.readdirSync(home).filter(f => f.startsWith('usage')), []);
});
