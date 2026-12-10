// Electron's app.setPath throws on Windows when the directory is missing; at startup that
// becomes a blocking error dialog. The override folder must exist before setPath sees it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { userDataOverride } from '../src/main/user-data.js';

test('creates a missing INFINITYKEYS_USER_DATA folder and returns it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ud-'));
  try {
    const want = path.join(dir, 'not', 'yet');
    assert.equal(userDataOverride({ INFINITYKEYS_USER_DATA: want }), want);
    assert.ok(fs.statSync(want).isDirectory());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('INFINITYKEYS_USER_DATA wins over the smoke folder, which is used alone otherwise', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-ud-'));
  try {
    const own = path.join(dir, 'own');
    assert.equal(userDataOverride({ INFINITYKEYS_SMOKE_DIR: dir, INFINITYKEYS_USER_DATA: own }), own);
    assert.equal(userDataOverride({ INFINITYKEYS_SMOKE_DIR: dir }), path.join(dir, 'userdata'));
    assert.ok(fs.statSync(path.join(dir, 'userdata')).isDirectory());
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('no override without either variable', () => {
  assert.equal(userDataOverride({}), null);
});
