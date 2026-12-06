// Uses one already installed model, a cloud-disabled scratch Ollama process, and a synthetic workspace.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, dsh, model, image, models] = process.argv.slice(2);
assert.ok(path.isAbsolute(source) && path.isAbsolute(dsh) && model && image && models,
  'Usage: node scripts/smoke-local-models.mjs <absolute app source> <absolute dsh> <installed tag> <synthetic png> <local model directory>');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'infinitykeys-model-smoke-'));
const cwd = path.join(root, 'fixtures');
const proof = 'FIXTURE-MINT-7319';
await fs.mkdir(cwd);
await fs.writeFile(path.join(cwd, 'answer.txt'), proof + '\n', { mode: 0o600 });
const env = { HOME: root, PATH: path.dirname(dsh) + ':' + process.env.PATH, DSH_HOME: path.join(root, 'dsh'),
  DSH_TELEMETRY_DISABLED: '1', INFINITYKEYS_HOME: path.join(root, 'vault'), INFINITYKEYS_KEYSTORE: 'file' };
Object.assign(process.env, { INFINITYKEYS_HOME: env.INFINITYKEYS_HOME, INFINITYKEYS_KEYSTORE: 'file' });
const module = (name) => import(pathToFileURL(path.join(source, 'src/core', name + '.js')).href);
const { Vault } = await module('vault');
const { createGateway } = await module('gateway');
const { listLocalModels, captionLocalImage } = await module('local-models');
const scratchPort = await new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address(); server.close(() => resolve(port));
  });
});
const isolated = `http://127.0.0.1:${scratchPort}`;
const daemon = spawn('/usr/local/bin/ollama', ['serve'], { env: {
  HOME: root, PATH: process.env.PATH, OLLAMA_MODELS: models, OLLAMA_HOST: '127.0.0.1:' + scratchPort,
  OLLAMA_NO_CLOUD: '1', OLLAMA_CONTEXT_LENGTH: '8192', OLLAMA_KEEP_ALIVE: '0', OLLAMA_MAX_LOADED_MODELS: '1'
}, stdio: 'ignore' });
let gw, harness, postCount = 0, checkedResult = false, callsOut = 0;
const fetchImpl = async (url, opts) => {
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'http://127.0.0.1:11434');
  assert.equal(opts.headers.Authorization, undefined);
  if (parsed.pathname === '/v1/chat/completions') {
    postCount++;
    const incoming = JSON.parse(opts.body);
    assert.equal(incoming.model, model);
    checkedResult ||= incoming.messages.some(m => m.role === 'tool' && String(m.content).includes(proof));
  } else assert.ok(['/api/show', '/api/tags', '/api/chat'].includes(parsed.pathname));
  const r = await fetch(isolated + parsed.pathname, opts);
  if (parsed.pathname === '/v1/chat/completions' && !r.ok) console.error('Local Ollama HTTP status:',r.status, (await r.clone().json().catch(()=>null))?.error?.message?.slice(0,150));
  if (parsed.pathname === '/v1/chat/completions' && r.ok) {
    const b = await r.clone().json();
    callsOut += b.choices?.[0]?.message?.tool_calls?.length || 0;
    console.error('Local model completion:', JSON.stringify({ stop: b.choices?.[0]?.finish_reason, calls: b.choices?.[0]?.message?.tool_calls?.length ?? 0 }));
  }
  return r;
};
try {
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) {
    try { ready = (await fetch(isolated + '/api/version', { signal: AbortSignal.timeout(400) })).ok; } catch {}
    if (!ready) await new Promise(r => setTimeout(r, 250));
  }
  assert.ok(ready, 'Cloud-disabled local daemon did not start');
  const models = await listLocalModels({ fetchImpl });
  assert.ok(models.some(m => m.name === model && m.vision && m.tools), 'Expected a local vision model with tools');
  const cap = await captionLocalImage(await fs.readFile(image), { model, format: 'png', fetchImpl });
  assert.ok(cap.caption.length >= 15, 'Expected a useful local caption');
  console.log('Actual cloud-disabled Ollama caption:', cap.caption);
  const vault = new Vault().init();
  gw = createGateway({ vault, localFetchImpl: fetchImpl, fetchImpl: async () => assert.fail('No cloud fallback is permitted') });
  vault.updateSettings({ gatewayPort: await gw.start(0) });
  const cli = path.join(source, 'src/cli/infinitykeys.js');
  harness = spawn(process.execPath, [cli, 'run', 'dsh', '--local-model', model,
    '--', '--profile', 'headless', '--json', '--permission-mode', 'read-only', '--approval-policy', 'never',
    'Use your read tool on the file answer.txt in the current directory, then reply with the exact contents. Do not guess. Do not use the network or change files.'],
    { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  harness.stderr.on('data', b => { if (err.length < 4096) err += b; });
  harness.stdout.on('data', b => { if (out.length < 200000) out += b; });
  const timer = setTimeout(() => harness.kill(), 180000);
  let code;
  try { [code] = await once(harness, 'close'); } finally { clearTimeout(timer); }
  const events = out.split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
  const final = events.findLast(e => e.type === 'final');
  assert.equal(code, 0, err.replace(/ik-[A-Za-z0-9_-]+/g, '[redacted]').slice(-1000) + ' ' + JSON.stringify({ postCount, callsOut, checkedResult, reason: final?.reason }));
  assert.ok(callsOut > 0 && checkedResult && final?.text?.includes(proof), JSON.stringify({ postCount, callsOut, checkedResult, reason: final?.reason }));
  console.log(JSON.stringify({ pinnedModel: model, localModelRequests: postCount, toolCalls: callsOut, fixtureResultVerified: checkedResult }));
} finally {
  harness?.kill();
  await gw?.stop();
  const closing = once(daemon, 'close').catch(() => {});
  if (daemon.exitCode == null) { daemon.kill(); await Promise.race([closing, new Promise(r => setTimeout(r, 2000))]); }
  await fs.rm(root, { recursive: true, force: true });
}
