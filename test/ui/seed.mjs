// UI-test fixture: fake demo vault + a second profile, each with an app passcode. FAKE data, temp home only.
// Usage: INFINITYKEYS_HOME=<tmp> INFINITYKEYS_KEYSTORE=file node test/ui/seed.mjs
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
if (!process.env.INFINITYKEYS_HOME || process.env.INFINITYKEYS_KEYSTORE !== 'file' || /\.infinitykeys\/?$/.test(process.env.INFINITYKEYS_HOME)) {
  console.error('Refusing: temp INFINITYKEYS_HOME and INFINITYKEYS_KEYSTORE=file required.'); process.exit(1);
}
execFileSync('node', [path.join(root, 'scripts', 'seed-demo.js')], { stdio: 'inherit', env: process.env });
const { ensureIndex, createProfile } = await import('../../src/core/profiles.js');
const { hashPasscode } = await import('../../src/core/remoteui.js');
ensureIndex();
const work = createProfile('Work');
const setPass = (profile, pass) => execFileSync('node', ['-e', `
  const { Vault } = await import('${root}/src/core/vault.js');
  const { hashPasscode } = await import('${root}/src/core/remoteui.js');
  new Vault().init().updateSettings({ security: { appPass: hashPasscode(${JSON.stringify(pass)}) } });`.replace(/^/, '')
  , '--input-type=module'], { env: { ...process.env, ...(profile ? { INFINITYKEYS_PROFILE: profile } : {}) }, stdio: 'inherit' });
setPass(null, 'default-pass-1');
setPass(work.id, 'work-pass-1');
console.log(JSON.stringify({ workId: work.id }));
