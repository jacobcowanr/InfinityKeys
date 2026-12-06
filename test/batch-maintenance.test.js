import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactPromptContext } from '../src/core/prompt-budget.js';
import { inspectRemoteAccess } from '../src/core/network-doctor.js';

test('manual compaction removes only identical adjacent plain context segments', () => {
  const c = {role:'context',text:'A repeated document.'};
  const code = {role:'context',text:'A repeated document.',source:'sticky'};
  const instruction = {role:'instruction',text:c.text};
  const input = {segments:[instruction,instruction,c,c,code,c]};
  const {plan,summary}=compactPromptContext(input);
  assert.deepEqual(plan.segments,[instruction,instruction,c,code,c]);
  assert.equal(input.segments.length,6);
  assert.equal(summary.compression.duplicateSegments,1);
  assert.equal(summary.applied,true);
  assert.doesNotMatch(JSON.stringify(summary),/repeated document/);
});

test('network doctor keeps addresses private and distinguishes configuration from reachability', () => {
  const options={ enabled:true, hosts:['100.100.0.2','192.168.2.4'], accessKey:'fixture-private' };
  const state=inspectRemoteAccess(options,{test:[{family:'IPv4',address:'100.100.0.2',internal:false}]});
  assert.equal(state.configuredTailscale,1);
  assert.equal(state.availableTailscale,1);
  assert.equal(state.configuredNonTailscale,1);
  assert.equal(state.checksRemoteReachability,false);
  assert.doesNotMatch(JSON.stringify(state),/100\.100|192\.168|fixture-private/);
  assert.equal(inspectRemoteAccess().mode,'loopback-only');
});
