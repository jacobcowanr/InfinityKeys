// Synthetic regressions for coordinator Medium patches. Fake keys and local fixtures only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { tempHome } from './helpers.js';
import { scanStaged } from '../src/core/hooks.js';
import { applyConfigChange, configChange } from '../src/core/agent-setup.js';
import { gitWorkTreeOf, writePrivate } from '../src/core/exporter.js';
import { geminiToOpenAIRequest } from '../src/core/gemini.js';
import { replaceFile } from '../src/core/paths.js';
import { updateProvidersFromFeed } from '../src/core/providers.js';

const tmp = (p = 'ik-wave2h-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('pre-commit includes type changes and fails closed when a staged object cannot be read', () => {
  const repo = tmp('ik-wave2h-git-');
  const g = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  try {
    g('init', '-q');
    fs.writeFileSync(path.join(repo, 'ok.txt'), 'hello\n');
    g('add', 'ok.txt');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
    fs.rmSync(path.join(repo, 'ok.txt'));
    fs.symlinkSync('missing-target', path.join(repo, 'ok.txt'));
    g('add', 'ok.txt');
    const names = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMRT'], { cwd: repo, encoding: 'utf8' });
    assert.match(names, /ok\.txt/);
    fs.rmSync(path.join(repo, '.git', 'objects'), { recursive: true, force: true });
    fs.mkdirSync(path.join(repo, '.git', 'objects'));
    assert.throws(() => scanStaged(repo), /could not be read|commit was refused/);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('configure removal refuses a git work tree and does not write a credential backup there', () => {
  const dir = tmp('ik-wave2h-cfg-');
  try {
    fs.mkdirSync(path.join(dir, '.git'));
    const env = { CODEX_HOME: dir, HOME: dir };
    const written = applyConfigChange(configChange('codex', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-fake', env }), { gitWorkTreeOf: () => null, writePrivate });
    const file = written.file;
    assert.throws(() => applyConfigChange(configChange('codex', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-fake', remove: true, env }), { gitWorkTreeOf, writePrivate }), /git work tree/);
    assert.equal(fs.readFileSync(file, 'utf8').includes('ik-fake'), true);
    assert.equal(fs.readdirSync(dir).some(n => n.includes('infinitykeys-backup')), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Gemini ANY mode keeps every allowed function name and drops the others', () => {
  const tools = [{ functionDeclarations: [{ name: 'weather' }, { name: 'time' }, { name: 'mail' }] }];
  const r = geminiToOpenAIRequest({ contents: [], tools, toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['weather', 'time'] } } }, 'm');
  assert.deepEqual(r.tools.map(t => t.function.name), ['weather', 'time']);
  assert.equal(r.tool_choice, 'required');
});

test('replaceFile does not follow a planted temporary symlink', { skip: process.platform === 'win32' }, () => {
  const dir = tmp('ik-wave2h-tmp-');
  try {
    const dest = path.join(dir, 'vault.enc');
    const outside = path.join(dir, 'outside.txt');
    fs.writeFileSync(dest, 'old');
    fs.writeFileSync(outside, 'keep');
    fs.symlinkSync(outside, `${dest}.${process.pid}.tmp`);
    replaceFile(dest, 'new');
    assert.equal(fs.readFileSync(dest, 'utf8'), 'new');
    assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('provider feed refuses an oversized body before parsing', async () => {
  const home = tempHome();
  try {
    await assert.rejects(updateProvidersFromFeed('https://feed.example/providers.json', {
      fetchImpl: async () => new Response('x'.repeat(2 * 1024 * 1024 + 10), { status: 200 })
    }), /too large|valid providers/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
