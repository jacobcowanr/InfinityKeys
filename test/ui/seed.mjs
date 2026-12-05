// UI-test fixture: fake demo vault + a second profile, each with an app passcode. FAKE data, temp home only.
// Usage: INFINITYKEYS_HOME=<tmp> INFINITYKEYS_KEYSTORE=file node test/ui/seed.mjs
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!process.env.INFINITYKEYS_HOME || process.env.INFINITYKEYS_KEYSTORE !== 'file' || /\.infinitykeys\/?$/.test(process.env.INFINITYKEYS_HOME)) {
  console.error('Refusing: temp INFINITYKEYS_HOME and INFINITYKEYS_KEYSTORE=file required.'); process.exit(1);
}
execFileSync('node', [path.join(root, 'scripts', 'seed-demo.js')], { stdio: 'inherit', env: process.env });
const { ensureIndex, createProfile } = await import('../../src/core/profiles.js');
const { hashPasscode } = await import('../../src/core/remoteui.js');
ensureIndex();
const work = createProfile('Work');
// import() needs file:// URLs: a bare Windows path (D:\...) reads as a URL with scheme "d:".
const modUrl = (...p) => JSON.stringify(pathToFileURL(path.join(root, ...p)).href);
const setPass = (profile, pass) => execFileSync('node', ['-e', `
  const { Vault } = await import(${modUrl('src', 'core', 'vault.js')});
  const { hashPasscode } = await import(${modUrl('src', 'core', 'remoteui.js')});
  new Vault().init().updateSettings({ security: { appPass: hashPasscode(${JSON.stringify(pass)}) } });`.replace(/^/, '')
  , '--input-type=module'], { env: { ...process.env, ...(profile ? { INFINITYKEYS_PROFILE: profile } : {}) }, stdio: 'inherit' });
setPass(null, 'default-pass-1');
setPass(work.id, 'work-pass-1');
console.log(JSON.stringify({ workId: work.id }));
