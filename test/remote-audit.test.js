// Remote connection entries live in their own audit trail, so a busy relay connection cannot push local key-use entries out.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';

tempHome();
const { appendAudit, searchAudit } = await import('../src/core/audit.js');
const { auditFile, remoteAuditFile } = await import('../src/core/paths.js');
const { Vault } = await import('../src/core/vault.js');
const rotated = (file) => file.replace(/\.jsonl$/, '.1.jsonl');

const local = (i, at) => ({ event: 'request', agent: `local-${i}`, agentLabel: 'Hermes', provider: 'groq', keyName: 'g', status: 200, ok: true, ...(at && { at }) });
const remote = (i, at) => ({ event: 'remote_call', agent: 'remote', agentLabel: 'Remote: Composio', tool: 'list_keys', ok: true, code: 'ok', n: i, ...(at && { at }) });

beforeEach(() => {
  for (const f of [auditFile(), rotated(auditFile()), remoteAuditFile(), rotated(remoteAuditFile())]) fs.rmSync(f, { force: true });
});

test('remote calls go to their own audit file and never rotate out local entries', () => {
  appendAudit(local(0));
  const kept = fs.readFileSync(auditFile(), 'utf8');
  for (let i = 0; i < 40; i++) appendAudit(remote(i), { remote: true, maxBytes: 300 });
  assert.equal(fs.readFileSync(auditFile(), 'utf8'), kept, 'the local file is exactly as it was');
  assert.ok(!fs.existsSync(rotated(auditFile())), 'the local trail did not rotate');
  assert.ok(!kept.includes('remote_call'), 'no remote call is in the local file');
  assert.ok(fs.existsSync(remoteAuditFile()) && fs.existsSync(rotated(remoteAuditFile())), 'the remote trail rotates on its own');
  assert.equal(searchAudit({ event: 'remote_call', limit: 1 })[0].n, 39, 'the newest remote call is still found');
  assert.equal(searchAudit({ agent: 'local-0' }).length, 1);
});

test('search merges local and remote entries newest first', () => {
  appendAudit(local(0, '2026-12-31T10:00:00.000Z'));
  appendAudit(remote(1, '2026-12-31T11:00:00.000Z'), { remote: true });
  appendAudit(local(2, '2026-12-31T12:00:00.000Z'));
  assert.deepEqual(searchAudit({}).map(e => e.agent), ['local-2', 'remote', 'local-0']);
  assert.deepEqual(searchAudit({ since: '2026-12-31T11:30:00.000Z' }).map(e => e.agent), ['local-2']);
  assert.equal(searchAudit({ agent: 'remote' }).length, 1);
});

test('Remove all data with history deletes the remote audit trail too', async () => {
  const { removeAllData, previewRemoveAll } = await import('../src/core/wipe.js');
  const vault = new Vault().init();
  appendAudit(remote(1), { remote: true });
  assert.equal(previewRemoveAll(vault).history, true, 'remote audit files count as history');
  const r = removeAllData(vault, { confirm: 'REMOVE ALL', keepSafetyCopy: false, history: true });
  assert.equal(r.history, true);
  assert.ok(!fs.existsSync(remoteAuditFile()) && !fs.existsSync(rotated(remoteAuditFile())), 'both remote trail files are gone');
});
