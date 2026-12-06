import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freeLaunchModels, freeLaunchCommand } from '../src/renderer/free-agent-launch.js';
import { launchPlan } from '../src/core/agent-setup.js';

test('launch preview only accepts guarded model names and fixed clients', () => {
  const combos = [
    { name: 'free-coding', strategy: 'free-priority' },
    { name: 'paid-default', strategy: 'priority' },
    { name: 'auto', strategy: 'free-priority' },
    { name: '-x', strategy: 'free-priority' },
    { name: 'name;echo nope', strategy: 'free-priority' },
    { name: 'name\nnext', strategy: 'free-priority' }
  ];
  assert.deepEqual(freeLaunchModels(combos), ['ik:free', 'free-coding']);
  assert.equal(freeLaunchCommand('opencode', 'free-coding', combos), 'infinitykeys run opencode --model free-coding');
  assert.equal(freeLaunchCommand('codex', 'ik:free', combos), 'infinitykeys run codex --model ik:free');
  for (const [tool, model] of [['codex','paid-default'], ['dsh','ik:free'], ['toString','ik:free'], ['opencode','auto'], ['opencode','missing'], ['codex','name;echo nope']]) {
    assert.equal(freeLaunchCommand(tool, model, combos), null);
  }
});

test('launchers pass the exact selected guarded model through the local gateway', () => {
  const opts = { baseUrl: 'http://127.0.0.1:8790', key: 'fake-launch-key', model: 'free-coding' };
  const oc = launchPlan('opencode', opts);
  const cfg = JSON.parse(oc.env.set.OPENCODE_CONFIG_CONTENT);
  assert.equal(cfg.model, 'infinitykeys/free-coding');
  assert.equal(cfg.provider.infinitykeys.options.baseURL, opts.baseUrl + '/v1');
  assert.ok(oc.args.includes('--standalone'));
  assert.equal(JSON.stringify(cfg).includes(opts.key), false);
  const codex = launchPlan('codex', opts);
  assert.equal(codex.args[codex.args.indexOf('-m') + 1], 'free-coding');
  assert.ok(codex.args.some(a => a.includes(opts.baseUrl + '/v1')));
  assert.equal(codex.args.includes(opts.key), false);
});
