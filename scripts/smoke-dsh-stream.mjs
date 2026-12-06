import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Uses the real DSH launcher and a synthetic streaming provider; the only tools read two disposable fixtures.
const [dsh, source] = process.argv.slice(2);
assert.ok(path.isAbsolute(dsh) && path.isAbsolute(source), 'Usage: node scripts/smoke-dsh-stream.mjs <absolute dsh> <absolute app source>');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'ik-real-dsh-'));
const cwd = path.join(root, 'fixture');
await fs.mkdir(cwd);
const names = ['café.txt', '茶.txt'];
const files = names.map(name => path.join(cwd, name));
const proofs = ['offline-fixture-indigo-482', 'offline-fixture-green-593'];
for (const [i, file] of files.entries()) await fs.writeFile(file, proofs[i] + '\n', { mode: 0o600 });
const env = {
  HOME: root, PATH: path.dirname(dsh) + ':' + process.env.PATH,
  DSH_HOME: path.join(root, 'dsh'), DSH_TELEMETRY_DISABLED: '1',
  INFINITYKEYS_HOME: path.join(root, 'vault'), INFINITYKEYS_KEYSTORE: 'file',
};
Object.assign(process.env, { INFINITYKEYS_HOME: env.INFINITYKEYS_HOME, INFINITYKEYS_KEYSTORE: 'file' });
const load = async (name) => import(pathToFileURL(path.join(source, name)).href);
const { Vault } = await load('src/core/vault.js');
const { createGateway } = await load('src/core/gateway.js');
const v = new Vault().init();
const base = 'http://127.0.0.1:1';
const key = v.addKey({ name: 'Test provider', provider: 'ollama', secret: 'synthetic-only-no-provider-key', baseUrl: base });
v.setChain([{ keyId: key.id, model: 'test-provider' }]);
let requestCount = 0;
let verified = false;
let errorHint;
const gw = createGateway({ vault: v, fetchImpl: async (url, init) => {
  try {
    assert.equal(new URL(url).origin, base, 'No external upstreams are permitted');
    const req = JSON.parse(init.body.toString());
    const stream = (chunks) => {
      const wire = Buffer.from(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n');
      let at = 0;
      return new Response(new ReadableStream({ pull(controller) {
        if (at >= wire.length) return controller.close();
        const end = Math.min(at + 7, wire.length);
        controller.enqueue(wire.subarray(at, end));
        at = end;
      } }), { headers: { 'Content-Type': 'text/event-stream' } });
    };
    const delta = (delta, finish_reason) => ({ choices: [{ index: 0, delta, finish_reason }] });
    const ids = ['ik-smoke-read-first', 'ik-smoke-read-second'];
    requestCount++;
    const results = ids.map(id => req.messages.find(m => m.role === 'tool' && m.tool_call_id === id));
    if (results.some(Boolean)) {
      for (const [i, result] of results.entries()) {
        assert.ok(result && JSON.stringify(result.content).includes(proofs[i]), 'DSH did not return both actual fixture contents');
      }
      verified = true;
      return stream([delta({ content: 'OFFLINE_TOOL_VERIFIED' }), delta({}, 'stop')]);
    }
    const read = req.tools?.find(t => t.function?.name === 'read');
    assert.ok(read, 'This harness does not expose its read tool');
    const props = read.function.parameters?.properties;
    const arg = ['path', 'file_path', 'filePath'].find(a => Object.hasOwn(props || {}, a));
    assert.ok(arg, 'The harness read tool uses an unfamiliar path field');
    const parts = files.map(file => {
      const data = JSON.stringify({ [arg]: file });
      const cut = data.length - 6;
      return [data.slice(0, cut), data.slice(cut)];
    });
    const open = (index) => delta({ tool_calls: [{ index, id: ids[index], type: 'function',
      function: { name: 'read', arguments: parts[index][0] } }] });
    const append = index => delta({ tool_calls: [{ index, function: { arguments: parts[index][1] } }] });
    return stream([open(0), open(1), append(0), append(1), delta({}, 'tool_calls')]);
  } catch (e) { errorHint = e.message; return Response.json({ error: { message: 'Synthetic fixture assertion failed' } }, { status: 502 }); }
}});
try {
  const port = await gw.start(0);
  v.updateSettings({ gatewayPort: port });
  const args = [path.join(source, 'src/cli/infinitykeys.js'), 'run', 'dsh', '--', '--profile', 'headless',
    '--json', '--permission-mode', 'read-only', '--approval-policy', 'never', 'Read the two fixtures in this temporary workspace.'];
  let output = '';
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
  const timer = setTimeout(() => child.kill('SIGTERM'), 45000);
  child.stdout.on('data', chunk => { if (output.length < 100000) output += chunk.toString(); });
  let code;
  try { [code] = await once(child, 'close'); } finally { clearTimeout(timer); }
  assert.equal(code, 0, errorHint ?? 'DSH did not complete');
  assert.ok(verified && output.includes('OFFLINE_TOOL_VERIFIED'), errorHint ?? 'No confirmed tool result');
  console.log(JSON.stringify({ interleavedFixtureReadsVerified: verified, providerRequests: requestCount, externalProviderRequests: 0 }));
} finally {
  await gw.stop();
  await fs.rm(root, { recursive: true, force: true });
}
