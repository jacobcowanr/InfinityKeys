// Native x64 CI only. Start the staged app with a throwaway vault; never prompt for Hello.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const nap = ms => new Promise(r => setTimeout(r, ms));

async function unusedPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(error => error ? reject(error) : resolve(port));
    });
  });
}
function fixtureCore(app, env, code) {
  return execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: path.join(path.dirname(app), 'resources', 'app'), env, timeout: 35_000, windowsHide: true, stdio: 'inherit'
  });
}
async function appSmoke(app, env) {
  const port = Number(env.INFINITYKEYS_GATEWAY_PORT);
  assert.ok(Number.isInteger(port) && port > 0 && port < 65536, 'Set the fixture port before the vault is created');
  const c = spawn(app, [], { cwd: path.dirname(app), env, windowsHide: true, stdio: 'ignore' });
  let launchError;
  c.on('error', err => { launchError = err; });
  try {
    for (let wait = 0; wait < 60; wait++) {
      if (launchError) throw launchError;
      if (c.exitCode !== null) throw new Error(`x64 app exited before gateway startup (${c.exitCode})`);
      let health;
      try {
        const r = await fetch('http://127.0.0.1:'+port+'/health', { redirect:'error', signal:AbortSignal.timeout(500) });
        if (r.ok) health = await r.json();
      } catch {}
      if (health?.ok === true && health.name === 'InfinityKeys') return;
      await nap(350);
    }
    throw new Error('Packaged x64 gateway did not become healthy');
  } finally {
    if (c.pid && c.exitCode === null) spawnSync(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'),
      ['/PID', String(c.pid), '/T', '/F'], { timeout:8000, windowsHide:true, stdio:'ignore' });
  }
}
async function run(app) {
  assert.equal(process.platform, 'win32');
  assert.equal(process.arch, 'x64');
  assert.equal(process.env.GITHUB_ACTIONS, 'true', 'Packaged x64 check runs on the CI runner only');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-win-x64-smoke-'));
  const imports = "import assert from 'node:assert/strict';import { Vault } from './src/core/vault.js';import { keyProtection } from './src/core/crypto.js';";
  try {
    for (const mode of ['fresh', 'legacy']) {
      const env = { ...process.env,
        INFINITYKEYS_HOME:path.join(root,mode,'vault'), INFINITYKEYS_USER_DATA:path.join(root,mode,'electron'),
        INFINITYKEYS_NO_STARTUP_CHECK:'1'
      };
      for (const key of ['INFINITYKEYS_KEYSTORE','INFINITYKEYS_PROFILE','INFINITYKEYS_PASSPHRASE','INFINITYKEYS_SMOKE_DIR','ELECTRON_RUN_AS_NODE','NODE_OPTIONS']) delete env[key];
      // Gateway port becomes a saved vault setting on init; the seeder and packaged app must share it.
      env.INFINITYKEYS_GATEWAY_PORT = String(await unusedPort());
      if (mode === 'legacy') fixtureCore(app,{...env,INFINITYKEYS_KEYSTORE:'file'}, imports+`
        const v = new Vault().init();
        const {id}=v.addKey({name:'x64 upgrade fixture',provider:'custom',baseUrl:'http://127.0.0.1:9/v1',secret:'synthetic-only-not-a-live-key'});
        v.setChain([{keyId:id,model:'fixture-only'}]);`);
      await appSmoke(app,env);
      fixtureCore(app,env,imports+`
        const v=new Vault().init();
        assert.equal(keyProtection(),'dpapi');
        ${mode === 'legacy' ? "assert.ok(v.listKeys().some(k=>k.name==='x64 upgrade fixture'));assert.equal(v.getChain()[0].model,'fixture-only');"
                           : "assert.equal(v.listKeys().length,0);"}
      `);
      console.log(`Packaged x64 ${mode} fixture: gateway startup and DPAPI vault reopen passed.`);
    }
  } finally { fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:150}); }
}
run(path.resolve(process.argv[2])).catch(e => { console.error(e.message); process.exitCode=1; });
