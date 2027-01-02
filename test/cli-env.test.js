// `infinitykeys env` writes a file that a shell loads back exactly, and that runs nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { tempHome } from './helpers.js';

const home = tempHome();
const { Vault } = await import('../src/core/vault.js');
test('same names get numbers, odd values survive a shell, retired keys stay out', { skip: process.platform === 'win32' }, () => {
  const v = new Vault().init(); const mark = path.join(home, 'ran');
  const values = { Groq: 'gsk_first_000000000000', groq: 'gsk_second_00000000000', Spaces: 'fake a b  c 000000', Runs: `fake$(touch ${mark})\`touch ${mark}\`000`, Hash: 'fake#000;000&000|0', Json: '{"type":"service_account","private_key":"-----BEGIN\\nfake\\n"}', Quote: "fake'000\"000$HOME" };
  for (const [name, secret] of Object.entries(values)) v.addKey({ name, provider: 'custom', secret });
  v.addKey({ name: 'Old', provider: 'custom', secret: 'fake-old-000000000000', lifecycle: 'revoked' });
  const file = path.join(home, 'out.env');
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'src', 'cli', 'infinitykeys.js'), 'env', file], { env: process.env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /Wrote 7 assignments/); assert.ok(!r.stdout.includes('fake'));
  assert.ok(!fs.readFileSync(file, 'utf8').includes('fake-old')); assert.match(fs.readFileSync(file, 'utf8'), /^GROQ_API_KEY=/, 'assignments only, as before');
  const names = ['GROQ_API_KEY', 'GROQ_API_KEY_2', 'SPACES_API_KEY', 'RUNS_API_KEY', 'HASH_API_KEY', 'JSON_API_KEY', 'QUOTE_API_KEY'];
  const out = spawnSync('/bin/bash', ['-c', `set -a; . "$1"; printf '%s\\0' ${names.map(n => `"$${n}"`).join(' ')}`, 'x', file], { encoding: 'utf8' });
  assert.deepEqual(out.stdout.split('\0').slice(0, -1), Object.values(values)); assert.equal(out.stderr, '');
  assert.ok(!fs.existsSync(mark), 'nothing ran');
});
