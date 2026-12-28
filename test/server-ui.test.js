// The app side of server control: the buttons each key shows, who may use them, and quiet health checks.
import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import { LOCKED_ALLOWED } from '../src/main/policy.js';
import { translate } from '../src/renderer/i18n.js';
import { serverControls } from '../src/renderer/server-row.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const row = (key) => serverControls(key, esc, (s) => s);
const acts = (html) => [...html.matchAll(/data-act="(\w+)"/g)].map(m => m[1]);
const linked = (state, extra = {}) => ({ id: 'k1', provider: 'custom', server: { host: 'thunder', state, idleMinutes: 20, message: '', ...extra } });

test('only Custom and RunPod keys offer to link a server', () => {
  assert.deepEqual(acts(row({ id: 'k1', provider: 'custom' })), ['serverLink']);
  assert.deepEqual(acts(row({ id: 'k1', provider: 'runpod' })), ['serverLink']);
  assert.equal(row({ id: 'k1', provider: 'openai' }), '');
  assert.equal(row({ id: 'k1', provider: 'custom', token: { kind: 'x' } }), '');
});

test('billing warning remains beside Stop while the server runs', () => {
  const html = row(linked('running'));
  assert.match(html, /may incur charges/);
  assert.ok(acts(html).includes('serverStop'));
  assert.doesNotMatch(row(linked('stopped')), /is running and may incur charges/);
});

test('the buttons follow the server state', () => {
  assert.deepEqual(acts(row(linked('stopped'))), ['serverStart', 'serverLink', 'serverUnlink']);
  assert.deepEqual(acts(row(linked('running'))), ['serverStop', 'serverSnapshot', 'serverLink', 'serverUnlink']);
  assert.deepEqual(acts(row(linked('starting'))), ['serverStop', 'serverLink', 'serverUnlink']);   // a start can be cancelled
  assert.deepEqual(acts(row(linked('stopping'))), ['serverLink', 'serverUnlink']);
  assert.deepEqual(acts(row(linked('failed'))), ['serverStart', 'serverStop', 'serverLink', 'serverUnlink']);
  assert.deepEqual(acts(row(linked('running', { host: 'runpod' }))), ['serverStop', 'serverLink', 'serverUnlink']);
});

test('the row says the state, the idle limit and any message, safely', () => {
  const html = row(linked('failed', { message: '<img src=x> may be billing.' }));
  assert.match(html, /Server: Failed/);
  assert.match(html, /stops after 20 idle min/);
  assert.match(html, /&lt;img src=x&gt; may be billing\./);
  assert.match(row(linked('running', { idleMinutes: 0 })), /auto-stop off/);
});

test('the reason a server did not start is shown in full, not cut off', () => {
  const html = row(linked('stopped', { message: 'RunPod answered 400: a long reason' }));
  assert.match(html, /class="small muted server-msg">RunPod answered 400: a long reason</);
  const css = fs.readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css.match(/\.server-msg \{[^}]*\}/)[0], /nowrap|ellipsis/);
});

test('a server that is on has a bright green Running label, and no other state does', () => {
  assert.match(row(linked('running')), /<span class="badge server-on">Running<\/span>/);
  for (const s of ['unknown', 'stopped', 'starting', 'stopping', 'failed']) assert.doesNotMatch(row(linked(s)), /server-on/, s);
});

test('no server action is allowed while the app is locked', () => {
  for (const c of ['link', 'unlink', 'detect', 'busy', 'start', 'stop', 'snapshot']) assert.equal(LOCKED_ALLOWED.has(`servers:${c}`), false, c);
});

test('the new controls are translated', () => {
  for (const s of ['Link server', 'Edit link', 'Start', 'Stop', 'Save snapshot', 'Unlink', 'Stop after idle minutes', 'Stop this server?']) {
    assert.notEqual(translate('es', s), s, s);
  }
});

test('agents can start and stop only through the gated MCP tools; the CLI, phone dashboard and gateway still cannot', () => {
  // The MCP server is the one agent surface with server control, and only behind agentServerControl.
  const mcp = fs.readFileSync(new URL('../src/mcp/server.js', import.meta.url), 'utf8');
  assert.match(mcp, /serverGate/);
  assert.match(mcp, /agentServerControl === true/);
  for (const f of ['src/cli/infinitykeys.js', 'src/remote/app.js', 'src/core/remoteui.js', 'src/core/gateway.js'])
    assert.doesNotMatch(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /servers:|server-control/, f);
});

test('a stopped server is not health-checked, so it is never filed as a broken key', async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { checkOne, checkAllKeys } = await import('../src/core/checker.js');
  const vault = new Vault().init();
  const id = vault.addKey({ name: 'my server', provider: 'custom', secret: 'fake-server-0000000000', baseUrl: 'https://server.example/v1' }).id;
  vault.setServer(id, { host: 'thunder', accountKeyId: 'x', state: 'stopped', idleMinutes: 20, port: 8000, message: '' });
  const calls = [];
  const fetchImpl = async (u) => { calls.push(String(u)); return new Response('{}', { status: 404 }); };
  assert.equal((await checkOne(vault, id, { fetchImpl })).state, 'unchecked');
  await checkAllKeys(vault, { fetchImpl });
  assert.deepEqual(calls, []);
  assert.match(vault.getKey(id).status.message, /not checked/);
});

test('editing a link keeps the server ID the app already tracks over an older address', async () => {
  const { linkFor } = await import('../src/core/server-link.js');
  const keys = [{ id: 'acc', provider: 'thundercompute' }];
  const input = { host: 'thunder', accountKeyId: 'acc', snapshotName: 'qwen', gpuType: 'a6000', numGpus: '1', cpuCores: '6', diskGb: '100' };
  const key = (state, uuid) => ({ id: 'k1', provider: 'custom', baseUrl: 'https://old111-8001.thundercompute.net/v1', server: { state, uuid, snapshotName: 'qwen', snapshotAt: 5 } });
  assert.equal(linkFor(key('starting', 'new222'), input, keys).uuid, 'new222');
  assert.equal(linkFor(key('failed', 'new222'), input, keys).uuid, 'new222');
  assert.equal(linkFor(key('stopped', 'new222'), input, keys).uuid, 'old111');   // gone: the address may name a newer one
  const fresh = linkFor({ ...key('x', null), server: undefined }, input, keys);
  assert.deepEqual([fresh.uuid, fresh.port, fresh.snapshotAt], ['old111', 8001, null]);
  assert.equal(linkFor(key('running', 'new222'), input, keys).snapshotAt, 5);
});

test('the controller says when a server is busy, so its link is not changed mid-operation', async () => {
  const { rig, fakeThunder, ready } = await import('./server-fakes.js');
  const host = fakeThunder(); host.snaps = [ready()];
  const r = await rig({ host, linkPatch: { state: 'stopped' } });
  const starting = r.control.start(r.k);
  assert.equal(r.control.busy(r.k), true);
  await starting;
  assert.equal(r.control.busy(r.k), false);
});
