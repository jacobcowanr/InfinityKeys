// What the built-in agent may touch: every file and command goes through this broker, which asks first and fails closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { tempHome } from './helpers.js';
import { createToolBroker, checkFolder } from '../src/agent-workspace/tools.js';
import { sandboxSupport, wrapCommand, wrapHarness } from '../src/agent-workspace/sandbox.js';
import { startToolServer } from '../src/agent-workspace/tool-server.js';

const FULL = { harness: true, commands: true, network: true, how: 'test' }, ALL = { read: 'ask', write: 'ask', run: 'ask', network: 'off' };
function setup(t, { policy = ALL, answer = 'once', sandbox = sandboxSupport(), ...rest } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ik-tools-'))), root = path.join(dir, 'project'), vault = path.join(dir, 'vault');
  fs.mkdirSync(root); fs.mkdirSync(vault); fs.writeFileSync(path.join(root, 'a.txt'), 'alpha\nbeta\n'); fs.writeFileSync(path.join(vault, 'vault.enc'), 'SEALED');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const asked = []; const state = { answer };
  const broker = createToolBroker({ root: () => root, policy: () => policy, hidden: [vault], sandbox,
    ask: async q => { asked.push(q); if (state.answer instanceof Error) throw state.answer; return state.answer; }, ...rest });
  return { dir, root, vault, asked, state, broker, call: (name, args, o) => broker.call(name, args, o) };
}

test('no folder means no tools, and a tool that is off is neither offered nor run', async t => {
  assert.deepEqual(createToolBroker({ root: () => null, policy: () => ALL, sandbox: FULL }).definitions(), []);
  const x = setup(t, { policy: { ...ALL, write: 'off', run: 'off' } });
  assert.deepEqual(x.broker.definitions().map(d => d.name), ['list_files', 'read_file', 'search_files']);
  const r = await x.call('write_file', { path: 'b.txt', content: 'x' });
  assert.equal(r.ok, false); assert.equal(fs.existsSync(path.join(x.root, 'b.txt')), false); assert.equal(x.asked.length, 0);
});

test('reading asks; no is no; "this chat" is remembered per kind; a broken prompt counts as no', async t => {
  const x = setup(t, { answer: 'deny' });
  assert.equal((await x.call('read_file', { path: 'a.txt' })).ok, false);
  x.state.answer = 'chat';
  assert.match((await x.call('read_file', { path: 'a.txt' })).text, /alpha/);
  await x.call('read_file', { path: 'a.txt' }); assert.equal(x.asked.length, 2, 'not asked a third time');
  x.state.answer = new Error('window gone');
  assert.equal((await x.call('write_file', { path: 'b.txt', content: 'x' })).ok, false, 'allowing reads does not allow writes');
  assert.equal(fs.existsSync(path.join(x.root, 'b.txt')), false);
  x.broker.forget(); x.state.answer = 'deny';
  assert.equal((await x.call('read_file', { path: 'a.txt' })).ok, false);
});

test('nothing outside the folder is reachable, by path or by link, and it is refused without asking', async t => {
  const x = setup(t, { answer: 'chat' });
  fs.symlinkSync(x.vault, path.join(x.root, 'link')); fs.symlinkSync(path.join(x.vault, 'vault.enc'), path.join(x.root, 'innocent.txt'));
  for (const p of ['../vault/vault.enc', path.join(x.vault, 'vault.enc'), 'link/vault.enc', 'innocent.txt', '/etc/hosts', '~/.ssh/id_rsa', 'a\0b'])
    for (const [tool, args] of [['read_file', { path: p }], ['write_file', { path: p, content: 'x' }], ['list_files', { path: p }]]) {
      const r = await x.call(tool, args); assert.equal(r.ok, false, `${tool} ${p}`); assert.doesNotMatch(r.text, /SEALED/);
    }
  assert.equal(x.asked.length, 0); assert.equal(fs.readFileSync(path.join(x.vault, 'vault.enc'), 'utf8'), 'SEALED');
  await x.call('write_file', { path: 'link/new.txt', content: 'x' }); assert.equal(fs.existsSync(path.join(x.vault, 'new.txt')), false);
});

test('files that usually hold secrets ask every time and are left out of search', async t => {
  const x = setup(t, { policy: { ...ALL, read: 'allow', write: 'allow' } });
  fs.writeFileSync(path.join(x.root, '.env'), 'TOKEN=alpha');
  assert.match((await x.call('read_file', { path: 'a.txt' })).text, /alpha/); assert.equal(x.asked.length, 0);
  x.state.answer = 'chat'; await x.call('read_file', { path: '.env' }); await x.call('read_file', { path: '.env' });
  assert.equal(x.asked.length, 2); assert.equal(x.asked[0].sensitive, true); assert.equal(x.asked[0].canRemember, false);
  const s = await x.call('search_files', { query: 'alpha' }); assert.match(s.text, /a\.txt:1/); assert.doesNotMatch(s.text, /TOKEN|\.env/);
});

test('writing shows what will change, and an edit must match exactly once', { skip: process.platform !== 'linux' }, async t => {
  const x = setup(t);
  assert.equal((await x.call('edit_file', { path: 'a.txt', old_text: 'beta', new_text: 'gamma' })).ok, true);
  assert.equal(fs.readFileSync(path.join(x.root, 'a.txt'), 'utf8'), 'alpha\ngamma\n');
  assert.match(x.asked[0].preview, /- beta/); assert.match(x.asked[0].preview, /\+ gamma/);
  assert.equal((await x.call('edit_file', { path: 'a.txt', old_text: 'a', new_text: 'b' })).ok, false);
  assert.equal((await x.call('write_file', { path: 'new/deep.txt', content: 'hi' })).ok, true);
  assert.equal(fs.readFileSync(path.join(x.root, 'new/deep.txt'), 'utf8'), 'hi');
});

test('commands are not offered where this computer cannot confine them', t => {
  const x = setup(t, { sandbox: { harness: false, commands: false, network: false, how: '' } });
  assert.equal(x.broker.definitions().some(d => d.name === 'run_command'), false);
  for (const [platform, has, commands] of [['win32', () => true, false], ['linux', () => false, false], ['linux', () => true, true], ['darwin', () => true, true]])
    assert.equal(sandboxSupport({ platform, exists: has }).commands, commands, platform);
});

test('Linux confinement hides the home folder and the vault, and cuts the network', () => {
  const { cmd, args } = wrapCommand({ command: 'ls', root: '/home/u/p', temp: '/tmp/t', hidden: ['/data/vault'], home: '/home/u', network: false }, { platform: 'linux' });
  const s = args.join(' '); assert.equal(cmd, 'bwrap');
  for (const part of ['--unshare-all', '--die-with-parent', '--tmpfs /home/u', '--bind /home/u/p /home/u/p', '--tmpfs /data/vault']) assert.ok(s.includes(part), part);
  assert.ok(s.indexOf('--tmpfs /home/u ') < s.indexOf('--bind /home/u/p')); assert.ok(!s.includes('--share-net'));
});

test('macOS confinement holds for real commands: no vault, no home, no writes outside, no network', { skip: process.platform !== 'darwin' }, async t => {
  const x = setup(t); let hits = 0;
  const srv = http.createServer((_q, s) => { hits++; s.end('REACHED'); }); await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const run = async command => (await x.call('run_command', { command })).text;
  assert.match(await run('cat a.txt && echo made > made.txt && cat made.txt'), /alpha[\s\S]*made/);
  assert.doesNotMatch(await run(`cat "${x.vault}/vault.enc"; ln -s "${x.vault}/vault.enc" l; cat l`), /SEALED/);
  assert.match(await run(`ls "${os.homedir()}/Documents"`), /not permitted|exit code/i);
  await run(`echo x > "${x.dir}/outside.txt"`); assert.equal(fs.existsSync(path.join(x.dir, 'outside.txt')), false);
  assert.doesNotMatch(await run(`/usr/bin/curl -sS -m 3 http://127.0.0.1:${srv.address().port}/`), /REACHED/); assert.equal(hits, 0);
  assert.doesNotMatch(await run('env'), /INFINITYKEYS|API_KEY/);
  assert.ok(x.asked.every(q => q.kind === 'run' && q.canRemember === false), 'every command asks');
});

test('stopping ends a running command and everything it started', { skip: process.platform === 'win32' || !sandboxSupport().commands }, async t => {
  const x = setup(t), stop = new AbortController(), t0 = Date.now();
  setTimeout(() => stop.abort(), 300);
  const r = await x.call('run_command', { command: 'sleep 20 & sleep 20; echo late > late.txt' }, { signal: stop.signal });
  assert.equal(r.ok, false); assert.ok(Date.now() - t0 < 5000);
});

test('the harness sandbox allows only its own files and the two local ports', { skip: process.platform !== 'darwin' }, async t => {
  const { spawnSync } = await import('node:child_process'); const x = setup(t);
  const srv = http.createServer((_q, s) => s.end('REACHED')); await new Promise(r => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const node = fs.realpathSync(process.execPath);
  const w = wrapHarness({ program: node, args: ['-e', `const fs=require('fs');const tryIt=f=>{try{return f()}catch(e){return e.code||'ERR'}};
    console.log(JSON.stringify([tryIt(()=>fs.readFileSync(${JSON.stringify(path.join(x.vault, 'vault.enc'))},'utf8')),tryIt(()=>fs.readdirSync(${JSON.stringify(os.homedir())}).length),tryIt(()=>require('child_process').execFileSync('/bin/ls').length),tryIt(()=>fs.writeFileSync('ok.txt','1'))]))`],
    readable: [path.dirname(path.dirname(node))], runtime: x.root, hidden: [x.vault], ports: [1] });
  const r = spawnSync(w.cmd, w.args, { cwd: x.root, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: x.root } });
  const [vault, home, exec, own] = JSON.parse(r.stdout);
  assert.equal(vault, 'EPERM'); assert.equal(home, 'EPERM'); assert.equal(exec, 'EPERM'); assert.equal(own, null, 'its own folder works');
});

test('a folder that holds the vault, the home folder or the whole disk can\'t be picked', t => {
  const home = tempHome(); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const x = setup(t);
  for (const bad of [os.homedir(), path.parse(os.homedir()).root, x.vault, x.dir]) assert.throws(() => checkFolder(bad, [x.vault]), /can't be used|contains/i, bad);
  assert.equal(checkFolder(x.root, [x.vault]), x.root);
});

test('the tool server only answers its own chat, and only from this computer\'s programs', async t => {
  const x = setup(t, { answer: 'once' }), s = await startToolServer({ broker: x.broker, signal: () => undefined }); t.after(() => s.stop());
  const rpc = (body, headers = {}) => fetch(s.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, auth = { Authorization: `Bearer ${s.token}` };
  assert.equal((await rpc(list)).status, 401); assert.equal((await rpc(list, { Authorization: 'Bearer nope' })).status, 401);
  assert.equal((await rpc(list, { ...auth, Origin: 'https://evil.example' })).status, 403);
  assert.match(await (await rpc(list, auth)).text(), /read_file/);
  assert.match(await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_file', arguments: { path: 'a.txt' } } }, auth)).text(), /alpha/);
  await s.stop(); await assert.rejects(rpc(list, auth));
});

test('attachments: text and pictures by content, never InfinityKeys\' own files or anything too large', async t => {
  const { readAttachment } = await import('../src/agent-workspace/attachments.js'), x = setup(t), f = (n, b) => { const p = path.join(x.root, n); fs.writeFileSync(p, b); return p; };
  assert.deepEqual(readAttachment(f('n.md', 'hi')), { kind: 'text', name: 'n.md', text: 'hi' }); assert.equal(readAttachment(f('fake.txt', Buffer.from('89504e470d0a', 'hex'))).kind, 'image');
  for (const bad of [f('b.bin', Buffer.from([1, 0, 2])), f('big.txt', 'x'.repeat(200 * 1024)), x.root]) assert.throws(() => readAttachment(bad));
  fs.symlinkSync(path.join(x.vault, 'vault.enc'), path.join(x.root, 'l')); assert.throws(() => readAttachment(path.join(x.root, 'l'), [x.vault]), /own files/);
});

test('writes refuse when the destination folder cannot be guaranteed', { skip: process.platform === 'linux' }, async t => {
  const x = setup(t, { policy: { read: 'allow', write: 'allow', run: 'off', network: 'off' } });
  const r = await x.call('write_file', { path: 'b.txt', content: 'x' });
  assert.equal(r.ok, false);
  assert.match(r.text, /cannot guarantee the destination folder/);
  assert.equal(fs.existsSync(path.join(x.root, 'b.txt')), false);
});
