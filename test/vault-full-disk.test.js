// A disk that fills up in the middle of a save must leave the saved vault alone, and the app must say it failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tempHome, posixShell } from './helpers.js';

const home = tempHome();
const core = f => pathToFileURL(path.join(import.meta.dirname, '..', 'src', 'core', f)).href;
/** Runs code in its own process, where no file may grow past about 20 to 40 KB: the system writes what fits, then refuses, like a full disk. */
const cramped = code => spawnSync(posixShell(), ['-c', 'ulimit -f 40; exec "$0" --input-type=module -e "$1"', process.execPath, code], { encoding: 'utf8', env: process.env });
const leftovers = () => fs.readdirSync(home).filter(f => f.endsWith('.tmp'));
const skip = process.platform === 'win32' ? 'needs a POSIX file size limit' : false;

test('a save that does not fit fails, and every key is still there', { skip }, async () => {
  const { Vault } = await import('../src/core/vault.js');
  const vault = new Vault().init();
  vault.mutate(d => { for (let i = 0; i < 300; i++) d.notes = [...(d.notes || []), `filler ${i} ${'0'.repeat(300)}`]; });
  const { id } = vault.addKey({ name: 'keep me', provider: 'custom', secret: 'fake-keep-me-000000000000', baseUrl: 'https://api.example.com/v1' });
  const r = cramped(`const { Vault } = await import(${JSON.stringify(core('vault.js'))});
    try { new Vault().setStatus(${JSON.stringify(id)}, { state: 'rate_limited' }); console.log('saved'); } catch (e) { console.log('failed ' + e.code); }`);
  assert.equal(r.stdout.trim(), 'failed EFBIG', r.stderr);
  assert.deepEqual(new Vault().read().keys.map(k => k.name), ['keep me']);
  assert.deepEqual(leftovers(), [], 'no cut-off copy stays behind');
});

test('the list of profiles survives the same', { skip }, async () => {
  const { listProfiles } = await import('../src/core/profiles.js');
  const { profilesIndexFile } = await import('../src/core/paths.js');
  listProfiles();
  const file = profilesIndexFile(), idx = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, active: 'default', profiles: [{ id: 'default', name: 'Default', createdAt: null, legacy: true }] };
  idx.profiles[0].name = 'Mine'; fs.writeFileSync(file, JSON.stringify(idx));
  const before = fs.readFileSync(file, 'utf8');
  const r = cramped(`const fs = (await import('node:fs')).default, { syncBuiltinESMExports } = await import('node:module');
    const p = await import(${JSON.stringify(core('profiles.js'))});
    const real = JSON.stringify; JSON.stringify = (v, ...a) => real(v && v.profiles ? { ...v, pad: '0'.repeat(200000) } : v, ...a);   // a list too big for what is left of the disk
    try { p.renameProfile('default', 'Other'); console.log('saved'); } catch (e) { console.log('failed ' + e.code); }`);
  assert.equal(r.stdout.trim(), 'failed EFBIG', r.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(leftovers(), []);
});
