// Compare two checkouts using a disposable synthetic activity log. Does not touch the installed app.
// Usage: node scripts/benchmark-local-refresh.mjs /path/to/baseline-checkout
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { mkdtempSync, writeFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const [baselineArg, candidateArg] = process.argv.slice(2);
if (!baselineArg) { console.error('Usage: node scripts/benchmark-local-refresh.mjs /path/to/baseline-checkout'); process.exit(2); }
const baseline = path.resolve(baselineArg);
const candidate = candidateArg ? path.resolve(candidateArg) : fileURLToPath(new URL('..', import.meta.url));
const home = mkdtempSync(path.join(os.tmpdir(), 'ik-perf-fixture-'));
process.env.INFINITYKEYS_HOME = home;
process.env.INFINITYKEYS_KEYSTORE = 'file';
delete process.env.INFINITYKEYS_PROFILE;
const load = async root => (await import(pathToFileURL(path.join(root, 'src/core/gateway.js')))).readGatewayLog;
try {
  const file = path.join(home, 'gateway-log.jsonl');
  const lines = Array.from({length: 13000}, (_, i) => JSON.stringify({ n:i, at:'2026-12-08T00:00:00.000Z', type:'served', provider:'fixture', path:'/v1/chat/completions', note:'Synthetic benchmark record' })).join('\n');
  writeFileSync(file, lines + '\n');
  const old = await load(baseline), next = await load(candidate);
  assert.deepEqual(old(200),next(200));
  const samples = new Map([[old,[]],[next,[]]]);
  for (let i=0;i<60;i++) for(const fn of i%2 ? [old,next]: [next,old]) {
    const start = performance.now(); fn(200); const ms=performance.now()-start;
    if (i>=10) samples.get(fn).push(ms);
  }
  const median = fn => samples.get(fn).sort((a,b)=>a-b)[25];
  console.log(JSON.stringify({bytes:statSync(file).size, events:200, samples:50, oldMedianMs:median(old), newMedianMs:median(next)}, null, 2));
} finally {rmSync(home,{recursive:true,force:true});}
