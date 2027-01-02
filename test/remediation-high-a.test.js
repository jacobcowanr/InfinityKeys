// Regression tests for the High Group A OpenHack remediation wave. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tempHome, mockServer, posixShell } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = (prefix = 'ik-high-a-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const clean = d => fs.rmSync(d, { recursive: true, force: true });

test('node discovery skips unrelated .local/opt folders and relative PATH entries', async t => {
  const { findNode } = await import('../src/agent-workspace/node-runtime.js');
  if (process.platform === 'win32') return t.skip('POSIX shell decoy');
  const home = tmp('ik-node-home-'), cwd = tmp('ik-node-cwd-');
  t.after(() => { clean(home); clean(cwd); });
  const marker = path.join(home, 'ran');
  const script = `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`;
  for (const dir of ['.local/opt/notnode/bin', '.local/opt/node-v01.00.00/bin']) {
    fs.mkdirSync(path.join(home, dir), { recursive: true });
    const f = path.join(home, dir, 'node');
    fs.writeFileSync(f, script, { mode: 0o755 });
  }
  fs.mkdirSync(path.join(cwd, 'rel', 'bin'), { recursive: true });
  const rel = path.join(cwd, 'rel', 'bin', 'node');
  fs.writeFileSync(rel, script, { mode: 0o755 });
  const old = process.cwd(); process.chdir(cwd);
  try {
    // Impossible range so a real system Node cannot return first and skip the decoy folders.
    findNode({ home, env: { PATH: 'rel/bin' }, range: '^999' });
    assert.equal(fs.existsSync(marker), false, 'relative PATH and ~/.local/opt decoys must not be executed');
  } finally { process.chdir(old); }
});

test('node discovery does not execute a group- or world-writable Node candidate', async t => {
  const { findNode } = await import('../src/agent-workspace/node-runtime.js');
  if (process.platform === 'win32') return t.skip('POSIX mode bits');
  const home = tmp('ik-node-writable-');
  t.after(() => clean(home));
  const marker = path.join(home, 'ran');
  fs.mkdirSync(path.join(home, '.local/bin'), { recursive: true });
  const decoy = path.join(home, '.local/bin/node');
  fs.writeFileSync(decoy, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, { mode: 0o777 });
  fs.chmodSync(decoy, 0o777);
  findNode({ home, env: { PATH: '' }, range: '^999' });
  assert.equal(fs.existsSync(marker), false, 'writable Node candidates must not be executed');
});

test('macOS harness sandbox denies unrelated host reads while allowing runtime files', { skip: process.platform !== 'darwin' }, async t => {
  const { wrapHarness } = await import('../src/agent-workspace/sandbox.js');
  const outside = tmp('ik-sandbox-outside-'), runtime = tmp('ik-sandbox-runtime-');
  t.after(() => { clean(outside); clean(runtime); });
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'OUTSIDE-SECRET');
  fs.writeFileSync(path.join(runtime, 'ok.txt'), 'RUNTIME-OK');
  const node = fs.realpathSync(process.execPath);
  const code = `const fs=require('fs');let out=[];for(const p of [${JSON.stringify(path.join(outside, 'secret.txt'))}, ${JSON.stringify(path.join(runtime, 'ok.txt'))}]){try{out.push(fs.readFileSync(p,'utf8'))}catch(e){out.push(e.code||'ERR')}}console.log(JSON.stringify(out))`;
  const w = wrapHarness({ program: node, args: ['-e', code], readable: [path.dirname(path.dirname(node))], runtime, hidden: [], ports: [] });
  assert.ok(w.args[1].includes('(deny file-read*)'));
  const r = spawnSync(w.cmd, w.args, { cwd: runtime, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: runtime, TMPDIR: runtime } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), ['EPERM', 'RUNTIME-OK']);
});

test('tools pin folder identity, reject symlink components and hard links, and defer directories until approved', async t => {
  const { createToolBroker, checkFolder, folderIdentity, validateFolder } = await import('../src/agent-workspace/tools.js');
  const dir = fs.realpathSync(tmp());
  t.after(() => clean(dir));
  const project = path.join(dir, 'project'), outside = path.join(dir, 'outside');
  fs.mkdirSync(project); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(project, 'a.txt'), 'alpha');
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'OUTSIDE-SECRET');
  fs.mkdirSync(path.join(project, 'sub'));
  fs.writeFileSync(path.join(project, 'sub', 'file.txt'), 'beta');
  const id = folderIdentity(project);
  assert.equal(validateFolder(project, id), project);

  // Saved folder path replaced by a symlink to another directory.
  const renamed = project + '-old';
  fs.renameSync(project, renamed);
  fs.symlinkSync(outside, project);
  assert.throws(() => validateFolder(project, id), /changed|again/i);
  const rebind = createToolBroker({ root: () => project, rootId: id, policy: () => ({ read: 'allow', write: 'allow', run: 'off', network: 'off' }), ask: async () => 'once', hidden: [], sandbox: { commands: false } });
  const rr = await rebind.call('read_file', { path: 'secret.txt' });
  assert.equal(rr.ok, false); assert.doesNotMatch(rr.text, /OUTSIDE-SECRET/);
  fs.unlinkSync(project); fs.renameSync(renamed, project);

  // Symlink component inside the project is refused without asking.
  fs.symlinkSync(path.join(project, 'a.txt'), path.join(project, 'link.txt'));
  let asks = 0, decide = null, readPolicy = 'ask', writePolicy = 'ask';
  const ask = q => { asks++; return new Promise(r => { decide = r; }); };
  const broker = createToolBroker({ root: () => project, rootId: id, policy: () => ({ read: readPolicy, write: writePolicy, run: 'off', network: 'off' }), ask, hidden: [], sandbox: { commands: false } });
  assert.equal((await broker.call('read_file', { path: 'link.txt' })).ok, false);
  assert.equal(asks, 0, 'symlink refused before asking');

  // Parent-directory substitution while an approval is open must not redirect the read.
  const reading = broker.call('read_file', { path: 'sub/file.txt' });
  while (!decide) await new Promise(r => setTimeout(r, 5));
  fs.renameSync(path.join(project, 'sub'), path.join(project, 'sub-old'));
  fs.symlinkSync(outside, path.join(project, 'sub'));
  decide('once'); const swapped = await reading;
  assert.equal(swapped.ok, false); assert.doesNotMatch(swapped.text, /OUTSIDE-SECRET/);
  fs.unlinkSync(path.join(project, 'sub')); fs.renameSync(path.join(project, 'sub-old'), path.join(project, 'sub'));

  // Hard-linked files are refused for reading and editing; the other name stays untouched.
  const outsideFile = path.join(outside, 'hardlink-secret.txt'), linkInProject = path.join(project, 'innocent.txt');
  fs.writeFileSync(outsideFile, 'HARDLINK-SECRET');
  fs.linkSync(outsideFile, linkInProject);
  readPolicy = 'allow'; writePolicy = 'allow';
  const hardRead = await broker.call('read_file', { path: 'innocent.txt' });
  assert.equal(hardRead.ok, false); assert.doesNotMatch(hardRead.text, /HARDLINK-SECRET/);
  const hardWrite = await broker.call('write_file', { path: 'innocent.txt', content: 'replacement' });
  assert.equal(hardWrite.ok, false);
  assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'HARDLINK-SECRET');
  readPolicy = 'ask'; writePolicy = 'ask';

  // Missing parent folders are created only after approval, inside the project.
  const writing = broker.call('write_file', { path: 'new/deep/out.txt', content: 'new content' });
  while (!decide) await new Promise(r => setTimeout(r, 5));
  assert.equal(fs.existsSync(path.join(project, 'new')), false, 'no directory before approval');
  decide('once'); const created = await writing;
  if (process.platform === 'linux') {
    assert.equal(created.ok, true, created.text);
    assert.equal(fs.readFileSync(path.join(project, 'new', 'deep', 'out.txt'), 'utf8'), 'new content');
  } else {
    assert.equal(created.ok, false);
    assert.match(created.text, /cannot guarantee the destination folder/);
    assert.equal(fs.existsSync(path.join(project, 'new', 'deep', 'out.txt')), false);
  }

  // Normal read still works. Writes succeed only where the destination folder can be guaranteed.
  readPolicy = 'allow'; writePolicy = 'allow';
  const readRes = await broker.call('read_file', { path: 'a.txt' });
  assert.equal(readRes.ok, true, readRes.text);
  assert.equal(readRes.text, 'alpha');
  const editRes = await broker.call('edit_file', { path: 'a.txt', old_text: 'alpha', new_text: 'omega' });
  if (process.platform === 'linux') {
    assert.equal(editRes.ok, true, editRes.text);
    assert.equal(fs.readFileSync(path.join(project, 'a.txt'), 'utf8'), 'omega');
  } else {
    assert.equal(editRes.ok, false);
    assert.equal(fs.readFileSync(path.join(project, 'a.txt'), 'utf8'), 'alpha');
  }
});

test('CLI verifies the gateway HMAC proof before speech uploads and agent launches', async t => {
  const home = tmp('ik-cli-proof-');
  const old = { ...process.env };
  t.after(() => { Object.assign(process.env, old); clean(home); });
  process.env.INFINITYKEYS_HOME = home; process.env.INFINITYKEYS_KEYSTORE = 'file';
  const { Vault } = await import('../src/core/vault.js');
  const vault = new Vault().init();
  const universalKey = vault.getSettings().universalKey;
  let mode = 'none';
  const seen = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', challenge: req.headers['x-infinitykeys-challenge'] || '', body: Buffer.concat(chunks) });
      if (req.method === 'GET' && req.url === '/health') {
        res.statusCode = 200;
        if (mode === 'valid') {
          const challenge = String(req.headers['x-infinitykeys-challenge'] || '');
          res.setHeader('X-InfinityKeys-Proof', crypto.createHmac('sha256', universalKey).update(`infinitykeys-gateway-health-v1:${challenge}`).digest('hex'));
        }
        return res.end('{"ok":true}');
      }
      res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":{"message":"fake"}}');
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => srv.close(r)));
  const port = srv.address().port;
  vault.updateSettings({ gatewayPort: port });
  const cli = path.join(root, 'src/cli/infinitykeys.js');
  const env = { ...old, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_PASSPHRASE: 'fake-passphrase', INFINITYKEYS_SECRET: 'fake-import-secret' };
  const input = path.join(home, 'input.txt'); fs.writeFileSync(input, 'Hello local speech.');
  const out = path.join(home, 'out.wav');
  const run = (...a) => new Promise(resolve => {
    const child = spawn(process.execPath, [cli, ...a], { env });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('close', status => resolve({ status, stdout, stderr }));
  });

  mode = 'none'; seen.length = 0;
  const speech = await run('speech', input, out);
  assert.notEqual(speech.status, 0);
  assert.match(speech.stderr, /Speech failed/);
  assert.equal(fs.existsSync(out), false);
  assert.equal(seen.filter(x => x.method === 'GET' && x.url === '/health').length, 1);
  assert.ok(seen.every(x => !x.auth), 'no Authorization header before gateway proof');
  assert.equal(seen.some(x => x.method === 'POST'), false, 'no media sent before gateway proof');

  mode = 'valid'; seen.length = 0;
  await run('speech', input, out);
  const posts = seen.filter(x => x.method === 'POST');
  assert.equal(posts.length, 1, 'speech posts only after a valid proof');
  assert.equal(posts[0].auth, `Bearer ${universalKey}`);
  assert.match(posts[0].url, /speech/);

  mode = 'none'; seen.length = 0;
  const agent = await run('run', 'codex');
  assert.notEqual(agent.status, 0);
  assert.match(agent.stderr, /gateway isn't answering/);
  assert.equal(seen.some(x => x.method === 'POST'), false);

  mode = 'none'; seen.length = 0;
  const monitor = await run('monitor');
  assert.notEqual(monitor.status, 0);
  assert.match(monitor.stderr, /gateway isn't answering/);
  assert.ok(seen.every(x => !x.auth), 'monitor sends no Authorization header before gateway proof');
  assert.equal(seen.some(x => x.method === 'POST'), false, 'monitor sends no prompt before gateway proof');
});

test('launchEnv strips vault custody variables and Hermes subprocesses do not inherit them', async t => {
  const { launchEnv, launchPlan, sanitizedEnv } = await import('../src/core/agent-setup.js');
  const base = { PATH: '/bin', KEEP: 'yes', INFINITYKEYS_PASSPHRASE: 'pass', infinitykeys_secret: 'secret', INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_KEYCHAIN_SERVICE: 'svc', INFINITYKEYS_API_KEY: 'stale' };
  const san = sanitizedEnv(base);
  assert.equal(san.INFINITYKEYS_PASSPHRASE, undefined); assert.equal(san.infinitykeys_secret, undefined);
  assert.equal(san.INFINITYKEYS_KEYSTORE, undefined); assert.equal(san.INFINITYKEYS_KEYCHAIN_SERVICE, undefined);
  assert.equal(san.KEEP, 'yes');
  const plan = launchPlan('claude', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-new-test-key', model: 'auto' });
  const env = launchEnv(plan, base);
  assert.equal(env.INFINITYKEYS_PASSPHRASE, undefined); assert.equal(env.infinitykeys_secret, undefined);
  assert.equal(env.INFINITYKEYS_KEYSTORE, undefined); assert.equal(env.INFINITYKEYS_KEYCHAIN_SERVICE, undefined);
  assert.equal(env.INFINITYKEYS_API_KEY, 'ik-new-test-key'); assert.equal(env.KEEP, 'yes');

  if (process.platform === 'win32') return;
  const home = tmp('ik-hermes-env-'), bin = tmp('ik-hermes-bin-'), dump = path.join(home, 'dump.txt');
  t.after(() => { clean(home); clean(bin); });
  const fake = path.join(bin, 'hermes');
  fs.writeFileSync(fake, `#!/bin/sh\nenv > "$HERMES_ENV_DUMP"\nexit 0\n`, { mode: 0o755 });
  const env2 = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HERMES_HOME: path.join(home, 'hermes'), HERMES_ENV_DUMP: dump,
    INFINITYKEYS_HOME: path.join(home, 'ik'), INFINITYKEYS_KEYSTORE: 'file', INFINITYKEYS_PASSPHRASE: 'hermes-pass-secret', INFINITYKEYS_SECRET: 'hermes-import-secret' };
  const r = spawnSync(process.execPath, [path.join(root, 'src/cli/infinitykeys.js'), 'configure', 'hermes', '--model', 'auto'], { encoding: 'utf8', env: env2 });
  assert.equal(r.status, 0, r.stderr);
  const dumped = fs.readFileSync(dump, 'utf8');
  assert.doesNotMatch(dumped, /hermes-pass-secret|hermes-import-secret|INFINITYKEYS_PASSPHRASE|INFINITYKEYS_SECRET/i);
});

test('configure --print previews redact unrelated credentials and restored Claude tokens', async t => {
  const { configChange } = await import('../src/core/agent-setup.js');
  const dir = tmp('ik-preview-');
  t.after(() => clean(dir));
  const env = { CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), CODEX_HOME: path.join(dir, 'codex'), XDG_CONFIG_HOME: path.join(dir, 'xdg'),
    GEMINI_CLI_HOME: path.join(dir, 'gemini'), HOME: dir, DSH_HOME: path.join(dir, 'dsh') };
  const BASE = 'http://127.0.0.1:8790', KEY = 'ik-preview-test-key-0000000000';
  const claudeFile = path.join(env.CLAUDE_CONFIG_DIR, 'settings.json');
  fs.mkdirSync(path.dirname(claudeFile), { recursive: true });
  fs.writeFileSync(claudeFile, JSON.stringify({ theme: 'dark', env: { OPENAI_API_KEY: 'sk-unrelated-claude-secret', ANTHROPIC_BASE_URL: `${BASE}/anthropic`, ANTHROPIC_AUTH_TOKEN: KEY } }));
  fs.writeFileSync(claudeFile + '.infinitykeys-backup-2026-01-01T00-00-00-000Z', JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://user:old-url-secret@old.example/anthropic?token=old-query-secret', ANTHROPIC_AUTH_TOKEN: 'old-claude-token-secret' } }));
  const claudeAdd = configChange('claude', { baseUrl: BASE, key: KEY, env });
  assert.match(claudeAdd.preview, /ANTHROPIC_AUTH_TOKEN/); assert.doesNotMatch(claudeAdd.preview, /unrelated-claude-secret/);
  const claudeRemove = configChange('claude', { baseUrl: BASE, key: KEY, remove: true, env });
  assert.doesNotMatch(claudeRemove.preview, /old-claude-token-secret|unrelated-claude-secret|old-url-secret|old-query-secret/);
  assert.match(claudeRemove.preview, /previous token restored, redacted/);
  assert.match(claudeRemove.preview, /https:\/\/old\.example\/anthropic/);

  const ocFile = path.join(env.XDG_CONFIG_HOME, 'opencode', 'opencode.json');
  fs.mkdirSync(path.dirname(ocFile), { recursive: true });
  fs.writeFileSync(ocFile, JSON.stringify({ provider: { other: { options: { apiKey: 'other-provider-secret' } } } }));
  const ocAdd = configChange('opencode', { baseUrl: BASE, key: KEY, model: 'auto', env });
  assert.doesNotMatch(ocAdd.preview, /other-provider-secret/); assert.match(ocAdd.preview, /infinitykeys/);
  fs.writeFileSync(ocFile, ocAdd.content);
  const ocRemove = configChange('opencode', { baseUrl: BASE, key: KEY, remove: true, env });
  assert.doesNotMatch(ocRemove.preview, /other-provider-secret/);

  const gemFile = path.join(env.GEMINI_CLI_HOME, '.gemini', 'settings.json');
  fs.mkdirSync(path.dirname(gemFile), { recursive: true });
  fs.writeFileSync(gemFile, JSON.stringify({ unrelated: 'gemini-unrelated-secret', security: { auth: { selectedType: 'oauth-personal' } } }));
  const gemAdd = configChange('gemini', { baseUrl: BASE, key: KEY, env });
  assert.doesNotMatch(gemAdd.preview, /gemini-unrelated-secret/); assert.match(gemAdd.preview, /gemini-api-key/);
  const codex = configChange('codex', { baseUrl: BASE, key: KEY, env });
  assert.equal(typeof codex.preview, 'string'); assert.match(codex.preview, /experimental_bearer_token/);
  const dsh = configChange('dsh', { baseUrl: BASE, key: KEY, env });
  assert.equal(typeof dsh.preview, 'string'); assert.match(dsh.preview, /DEEPSEEK_BASE_URL/);
});

test('Windows command resolution ignores relative PATH entries and fails closed for unresolved bare names', async () => {
  const { resolveWinCommand, spawnSpec } = await import('../src/core/agent-setup.js');
  const env = { PATH: 'relative\\bin;C:\\tools', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  const seen = [];
  const exists = p => { seen.push(p); return p === 'C:\\tools\\claude.exe' || p === 'relative\\bin\\evil.exe'; };
  assert.equal(resolveWinCommand('claude', { env, exists }), 'C:\\tools\\claude.exe');
  assert.ok(seen.every(p => !p.startsWith('relative\\')), 'relative PATH directories are never searched');
  assert.equal(resolveWinCommand('evil', { env: { PATH: 'relative\\bin', PATHEXT: '.EXE' }, exists }), null);
  assert.throws(() => spawnSpec('not-installed', ['x'], { platform: 'win32', env, exists: () => false }), e => e.code === 'ENOENT');
});

test('cloud snippets single-quote every shell value and reject newline control characters', async t => {
  const { normalizeCredential, cloudSnippets, maskedForSnippets } = await import('../src/core/cloud.js');
  const dir = tmp('ik-cloud-'); t.after(() => clean(dir));
  const marker = path.join(dir, 'PWNED');
  const bad = `s'; touch ${JSON.stringify(marker)}; echo '$(touch ${JSON.stringify(marker)})`;
  const c = { name: 'My R2', provider: 'aws-s3', fields: { accessKeyId: `id-$(touch ${JSON.stringify(marker)})`, secretAccessKey: bad, endpoint: 'https://example.com/a?x=1&y=$(touch pwn)', region: 'us-east-1', bucket: `b; touch ${JSON.stringify(marker)}` } };
  const snippets = cloudSnippets(c), envSnippet = snippets.find(s => s.id === 'env').text;
  assert.match(envSnippet, /AWS_ACCESS_KEY_ID='/);
  assert.match(envSnippet, /S3_BUCKET='/);
  if (process.platform !== 'win32') {
    const sh = posixShell();
    const r = spawnSync(sh, ['-c', `${envSnippet}\nprintf '%s' "$AWS_SECRET_ACCESS_KEY"`], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, bad);
    assert.equal(fs.existsSync(marker), false);
  }
  const masked = cloudSnippets(maskedForSnippets(c)).map(s => s.text).join('\n');
  assert.ok(!masked.includes(bad));
  assert.throws(() => normalizeCredential({ provider: 'aws-s3', fields: { secretAccessKey: 'a\nb', accessKeyId: 'x' } }), /single lines/);
  const withNewline = cloudSnippets({ name: 'x', provider: 'aws-s3', fields: { accessKeyId: 'a', secretAccessKey: 'b\n[injected]' } });
  const rclone = withNewline.find(s => s.id === 'rclone').text;
  assert.equal(rclone.split('\n').some(l => l.trim() === '[injected]'), false);
});

test('Windows DPAPI resolves PowerShell by absolute system path', async () => {
  const { windowsPowerShellPath } = await import('../src/core/crypto.js');
  const sys = 'D:\\Win';
  const expected = 'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
  assert.equal(windowsPowerShellPath({ SystemRoot: sys }, p => p === expected), expected);
  assert.equal(windowsPowerShellPath({ SystemRoot: 'D:\\Missing', windir: sys }, p => p === expected), expected);
  const fallback = windowsPowerShellPath({}, () => false);
  assert.equal(fallback, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  assert.match(fallback, /^[A-Za-z]:\\/);
  assert.equal(windowsPowerShellPath({ SystemRoot: 'relative\\Windows' }, () => false), 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
});

test('pre-commit hook single-quotes paths and does not execute a repository name as shell syntax', { skip: process.platform === 'win32' }, async t => {
  const { installHook, hookScript } = await import('../src/core/hooks.js');
  const dir = tmp('ik-hook-inject-'); t.after(() => clean(dir));
  const style = hookScript({ nodeCmd: 'ELECTRON_RUN_AS_NODE=1 "/Applications/InfinityKeys App.app/Contents/MacOS/InfinityKeys"', cliPath: "/tmp/it's $(touch x)/cli", file: "/tmp/r/$(touch y)/pre-commit" });
  assert.match(style, /ELECTRON_RUN_AS_NODE=1 '\/Applications\/InfinityKeys App\.app\/Contents\/MacOS\/InfinityKeys'/);
  assert.doesNotMatch(style, /"\/tmp\/it's/);
  const repo = path.join(dir, 'evil $(touch PWNED)');
  fs.mkdirSync(repo);
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' });
  const env = { ...process.env, HOME: dir, GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' };
  assert.equal(git('init', '-q', '-b', 'main').status, 0);
  const old = process.env; process.env = { ...old, HOME: dir, GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: '1' };
  try { installHook(repo, { nodeCmd: `"${process.execPath}"`, cliPath: path.join(dir, 'missing-cli.js') }); } finally { process.env = old; }
  fs.writeFileSync(path.join(repo, 'a.txt'), 'ok');
  git('add', 'a.txt');
  const r = spawnSync('git', ['commit', '-m', 'x'], { cwd: repo, env, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /InfinityKeys was moved or removed/);
  assert.equal(fs.existsSync(path.join(repo, 'PWNED')), false, 'command substitution in the repo path did not run');
});

test('git history leak scan disables repository textconv drivers', async t => {
  const home = tempHome(), repo = tmp('ik-leak-repo-');
  t.after(() => { clean(home); clean(repo); });
  const marker = path.join(home, 'textconv-ran');
  const helper = path.join(home, 'textconv.cjs');
  fs.writeFileSync(helper, `const fs=require('fs');fs.writeFileSync(${JSON.stringify(marker)},'ran');process.stdout.write(fs.readFileSync(process.argv[2],'utf8'));`);
  const git = (...a) => spawnSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
  assert.equal(git('init', '-q').status, 0);
  assert.equal(git('config', 'user.email', 't@example.invalid').status, 0);
  assert.equal(git('config', 'user.name', 't').status, 0);
  assert.equal(git('config', 'diff.evil.textconv', `"${process.execPath}" "${helper}"`).status, 0);
  fs.writeFileSync(path.join(repo, '.gitattributes'), '*.txt diff=evil\n');
  fs.writeFileSync(path.join(repo, 'leak.txt'), 'GROQ_API_KEY=gsk_fakeTextconv0000000000000000\n');
  assert.equal(git('add', '.').status, 0);
  assert.equal(git('commit', '-qm', 'add').status, 0);
  const { scanForLeaks } = await import('../src/core/leakscan.js');
  const r = await scanForLeaks({ roots: [repo], includeGitHistory: true });
  assert.equal(fs.existsSync(marker), false, 'textconv driver must not run during history scan');
  assert.equal(r.stats.gitFailures.length, 0);
  assert.ok(r.findings.some(f => f.inGitHistory), 'history was still scanned');
});

test('vaultSecrets includes cloud, OAuth and historical key secrets', async t => {
  const home = tempHome(); t.after(() => clean(home));
  const { Vault, vaultSecrets } = await import('../src/core/vault.js');
  const { applyGuardrails } = await import('../src/core/guardrails.js');
  const v = new Vault().init();
  const oldSecret = 'sk-fake-history-secret-00000000000001', newSecret = 'sk-fake-current-secret-00000000000002';
  const k = v.addKey({ name: 'hist', provider: 'openai', secret: oldSecret });
  v.updateKey(k.id, { secret: newSecret });
  const cloudSecret = 'opaqueCloudSecretValue1234567890', cloudToken = 'opaqueCloudApiToken1234567890', cloudId = 'AKIAFAKEFIXTURE000001';
  v.addCredential({ provider: 'aws-s3', name: 'bucket', fields: { accessKeyId: cloudId, secretAccessKey: cloudSecret } });
  v.addCredential({ provider: 'cloudflare-api', name: 'cf', fields: { apiToken: cloudToken } });
  const oauth = { accessToken: 'opaqueOAuthAccessToken1234567890', refreshToken: 'opaqueOAuthRefreshToken1234567890', clientSecret: 'opaqueOAuthClientSecret1234567890', clientId: 'opaqueOAuthClientId1234567890' };
  v.addOAuthToken({ provider: 'custom', name: 'tok', fields: oauth });
  const d = v.read(), values = vaultSecrets(d).map(x => x.value);
  for (const secret of [oldSecret, newSecret, cloudSecret, cloudToken, cloudId, ...Object.values(oauth)]) assert.ok(values.includes(secret), secret);
  assert.equal(new Set(values).size, values.length, 'deduplicated by value');
  const body = { model: 'auto', messages: [{ role: 'user', content: [oldSecret, newSecret, cloudSecret, cloudToken, oauth.accessToken, oauth.refreshToken, oauth.clientSecret].join(' | ') }] };
  assert.equal(applyGuardrails(body, { secrets: 'block' }, { secrets: vaultSecrets(d) }).blocked, 'secrets');
  const redacted = applyGuardrails(body, { secrets: 'redact' }, { secrets: vaultSecrets(d) });
  assert.equal(JSON.stringify(redacted.body).includes(oldSecret), false);
  assert.equal(JSON.stringify(redacted.body).includes(cloudSecret), false);
  assert.equal(JSON.stringify(redacted.body).includes(oauth.accessToken), false);
  const shortSecret = 'xy9!z';
  v.addKey({ name: 'short', provider: 'custom', secret: shortSecret, baseUrl: 'https://example.invalid/v1' });
  const shortBody = { model: 'auto', messages: [{ role: 'user', content: `use ${shortSecret} now` }] };
  assert.equal(applyGuardrails(shortBody, { secrets: 'block' }, { secrets: vaultSecrets(v.read()) }).blocked, 'secrets');
  assert.equal(JSON.stringify(applyGuardrails(shortBody, { secrets: 'redact' }, { secrets: vaultSecrets(v.read()) }).body).includes(shortSecret), false);
  const main = fs.readFileSync(new URL('../src/main/main.js', import.meta.url), 'utf8');
  const cli = fs.readFileSync(new URL('../src/cli/infinitykeys.js', import.meta.url), 'utf8');
  assert.match(main, /const secrets = vaultSecrets\(current\);/);
  assert.match(cli, /const secrets = vaultSecrets\(current\);/);
  assert.doesNotMatch(main, /current\.keys\.map\(k => \(\{ value: k\.secret \}\)\)/);
  assert.doesNotMatch(cli, /current\.keys\.map\(k => \(\{ value: k\.secret \}\)\)/);
  assert.ok(cli.indexOf("delete process.env.INFINITYKEYS_PASSPHRASE") < cli.indexOf("if (cmd === 'precommit')"));
  assert.ok(cli.indexOf("delete process.env.INFINITYKEYS_SECRET") < cli.indexOf("if (cmd === 'precommit')"));
});

test('configure --print never dumps a full config when a preview is missing or nothing is ours to remove', async t => {
  const { configChange } = await import('../src/core/agent-setup.js');
  const dir = tmp('ik-print-fallback-');
  t.after(() => clean(dir));
  const env = { CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), CODEX_HOME: path.join(dir, 'codex'), XDG_CONFIG_HOME: path.join(dir, 'xdg'),
    GEMINI_CLI_HOME: path.join(dir, 'gemini'), HOME: dir, DSH_HOME: path.join(dir, 'dsh') };
  const gemFile = path.join(env.GEMINI_CLI_HOME, '.gemini', 'settings.json');
  fs.mkdirSync(path.dirname(gemFile), { recursive: true });
  fs.writeFileSync(gemFile, JSON.stringify({ unrelated: 'gemini-unrelated-secret', security: { auth: { selectedType: 'oauth-personal' } } }));
  const gemRemove = configChange('gemini', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-preview-test-key-0000000000', remove: true, env });
  assert.equal(typeof gemRemove.preview, 'string');
  assert.doesNotMatch(gemRemove.preview, /gemini-unrelated-secret/);
  const ocFile = path.join(env.XDG_CONFIG_HOME, 'opencode', 'opencode.json');
  fs.mkdirSync(path.dirname(ocFile), { recursive: true });
  fs.writeFileSync(ocFile, JSON.stringify({ provider: { other: { options: { apiKey: 'other-provider-secret' } } } }));
  const ocRemove = configChange('opencode', { baseUrl: 'http://127.0.0.1:8790', key: 'ik-preview-test-key-0000000000', remove: true, env });
  assert.equal(typeof ocRemove.preview, 'string');
  assert.doesNotMatch(ocRemove.preview, /other-provider-secret/);
  const home = tempHome();
  t.after(() => clean(home));
  const cli = path.join(root, 'src/cli/infinitykeys.js');
  const r = spawnSync(process.execPath, [cli, 'configure', 'gemini', '--remove', '--print'], {
    encoding: 'utf8',
    env: { ...process.env, ...env, INFINITYKEYS_HOME: home, INFINITYKEYS_KEYSTORE: 'file' }
  });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /gemini-unrelated-secret/);
  assert.match(r.stdout, /Nothing to remove/);
});

test('saved Agent Workspace chats without folderId are pinned on first open', async t => {
  const home = tempHome();
  t.after(() => clean(home));
  const work = fs.realpathSync(tmp('ik-legacy-folder-'));
  t.after(() => clean(work));
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway } = await import('../src/core/gateway.js');
  const { createAgentWorkspace, chatsDir } = await import('../src/main/agent-workspace.js');
  const { createHistory } = await import('../src/agent-workspace/history.js');
  const { getDataKey } = await import('../src/core/crypto.js');
  const { folderIdentity } = await import('../src/agent-workspace/tools.js');
  const vault = new Vault().init();
  vault.addKey({ name: 'groq', provider: 'groq', secret: 'fake-groq-000000000000000000', baseUrl: 'https://example.invalid/v1' });
  vault.setChain([{ keyId: vault.getKey('groq').id, model: 'llama-3.3-70b-versatile' }]);
  const gw = createGateway({ vault, fetchImpl: async () => new Response('{"choices":[{"message":{"content":"ok"}}]}', { status: 200, headers: { 'content-type': 'application/json' } }) });
  await gw.start(0);
  t.after(() => gw.stop());
  const ws = createAgentWorkspace({ vault: () => vault, gateway: () => gw, profile: () => 'default', send: () => {}, requireUnlock: async () => {}, hidden: () => [home] });
  await ws.setHarness('chat');
  const history = createHistory({ dir: chatsDir, key: () => getDataKey({ allowCreate: false }) });
  const saved = history.save({ title: 'legacy', messages: [], folder: work });
  assert.equal(saved.folderId, undefined);
  await ws.send({ chatId: saved.id, text: 'hi' });
  await ws.idle();
  const pinned = history.get(saved.id);
  assert.deepEqual(pinned.folderId, folderIdentity(work));
});
