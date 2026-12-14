// Explicit local integration check: installed CLIs, fresh homes, fixture credentials, mock upstream only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { tempHome, mockServer } from './helpers.js';
import { launchPlan, launchEnv, configChange, applyHermesSteps } from '../src/core/agent-setup.js';

test('installed Hermes and OpenCode reply through IK using isolated client homes', { timeout: 180000 }, async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  const upstream = await mockServer((req, body) => {
    const parsed = JSON.parse(body || '{}');
    if (parsed.stream) return { headers: { 'content-type': 'text/event-stream' }, stream: ['data: {"id":"fixture","object":"chat.completion.chunk","model":"fixture-model","choices":[{"index":0,"delta":{"role":"assistant","content":"ready"},"finish_reason":null}]}\n\n', 'data: {"id":"fixture","object":"chat.completion.chunk","model":"fixture-model","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":1,"total_tokens":9}}\n\n', 'data: [DONE]\n\n'] };
    return { body: { id: 'fixture', object: 'chat.completion', model: 'fixture-model', choices: [{ index: 0, message: { role: 'assistant', content: 'ready' }, finish_reason: 'stop' }], usage: { prompt_tokens: 8, completion_tokens: 1 } } };
  });
  const vault = new Vault().init();
  const key = vault.addKey({ provider: 'custom', name: 'Fixture', secret: 'fixture-upstream', baseUrl: upstream.url + '/v1' });
  vault.setStatus(key.id, { state: 'valid' });
  const gateway = createGateway({ vault });
  const events = []; gateway.onEvent(e => events.push({ type: e.type, path: e.path, status: e.status, agent: e.agent }));
  try {
    await gateway.start(0);
    for (const client of ['hermes', 'opencode']) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ik-${client}-integration-`));
      const session = gateway.prepareClient(client, key.id, 'fixture-model');
      const args = client === 'hermes' ? ['--query-file', '-', '--oneshot', '-Q', '--ignore-user-config', '--ignore-rules', '--max-turns', '1'] : ['run', '--format', 'json', 'Reply with ready'];
      const plan = launchPlan(client, { baseUrl: session.baseUrl, key: vault.getSettings().universalKey, model: 'fixture-model', args });
      assert.ok(!plan.args.join(' ').includes(vault.getSettings().universalKey));
      const env = launchEnv(plan, { PATH: process.env.PATH, HOME: dir, HERMES_HOME: dir, XDG_CONFIG_HOME: path.join(dir, 'config'), XDG_DATA_HOME: path.join(dir, 'data'), XDG_CACHE_HOME: path.join(dir, 'cache'), XDG_STATE_HOME: path.join(dir, 'state') });
      if (client === 'hermes') {
        const change = configChange('hermes', { baseUrl: session.baseUrl, key: vault.getSettings().universalKey, model: 'fixture-model', setDefault: true, env: { HERMES_HOME: dir } });
        assert.ok(!JSON.stringify(change.steps).includes(vault.getSettings().universalKey));
        applyHermesSteps(change, { gitWorkTreeOf: () => null, run: args => spawnSync('hermes', args, { env, encoding: 'utf8', timeout: 30000 }) });
        assert.ok(fs.readFileSync(path.join(dir, 'config.yaml'), 'utf8').includes('infinitykeys'));
      }
      const output = await new Promise((resolve, reject) => {
        const child = spawn(plan.bin, plan.args, { env, cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
        if (process.platform !== 'win32') {
          const listing = spawnSync('ps', ['-p', String(child.pid), '-o', 'command='], { encoding: 'utf8' });
          assert.ok(!listing.stdout.includes(vault.getSettings().universalKey), 'plain ps excludes the fixture universal key');
        }
        let text = '';
        const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`${client} timed out`)); }, 70000);
        child.stdout.on('data', b => { text += b; });
        child.stderr.resume();
        child.once('error', e => { clearTimeout(timer); reject(e); });
        child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve(text) : reject(new Error(`${client} exited ${code}`)); });
        child.stdin.end('Reply with ready');
      });
      assert.match(output, /ready/);
      const confirmationDeadline = Date.now() + 3000;
      while (!gateway.clientStatus(session.id).connected && Date.now() < confirmationDeadline) await new Promise(r => setTimeout(r, 50));
      assert.equal(gateway.clientStatus(session.id).connected, true, `${client} reached its dedicated gateway route; metadata: ${JSON.stringify(events)}`);
      if (client === 'hermes') {
        const named = await new Promise((resolve, reject) => {
          const child = spawn('hermes', ['chat', '--provider', 'infinitykeys', '-m', 'fixture-model', '--query-file', '-', '--oneshot', '-Q', '--max-turns', '1'], {
            env: { PATH: process.env.PATH, HOME: dir, HERMES_HOME: dir, XDG_CACHE_HOME: path.join(dir, 'cache') }, cwd: dir, stdio: ['pipe', 'pipe', 'pipe']
          });
          let text = '', diagnostics = ''; const timer = setTimeout(() => { child.kill(); reject(new Error('Named Hermes provider timed out')); }, 60000);
          child.stdout.on('data', b => { text += b; }); child.stderr.on('data', b => { diagnostics += b; });
          child.once('error', e => { clearTimeout(timer); reject(e); });
          child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve(text) : reject(new Error('Named Hermes provider failed: ' + (diagnostics + text).split(vault.getSettings().universalKey).join('[redacted]').split('Reply with ready').join('[prompt]').slice(-2000))); });
          child.stdin.end('Reply with ready');
        });
        assert.match(named, /ready/, 'named Hermes provider resolves the stored .env reference');
      }

    }
  } finally { await gateway.stop(); await upstream.close(); }
});
