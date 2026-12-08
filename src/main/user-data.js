// Where Electron keeps its own state when a test, smoke run or second install asks for a separate folder.
// app.setPath throws when the folder is missing (on Windows the startup error becomes a blocking dialog),
// so the folder is created first.
import fs from 'node:fs';
import path from 'node:path';

/** The userData override from the environment, created if missing; null when there is none. */
export function userDataOverride(env = process.env) {
  const dir = env.INFINITYKEYS_USER_DATA || (env.INFINITYKEYS_SMOKE_DIR ? path.join(env.INFINITYKEYS_SMOKE_DIR, 'userdata') : null);
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
