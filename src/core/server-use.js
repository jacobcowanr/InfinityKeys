// How busy each linked key is: requests in progress and when it was last used. The app, `infinitykeys gateway` and the
// MCP server each keep their own, and share the last use in a small file: the app stops idle servers, and must know
// about requests it did not send itself. A key nobody used yet counts from the start of this program.
import fs from 'node:fs';
import { serverUseFile, replaceFile } from './paths.js';

const SHARE_MS = 30_000;            // how often a program writes the use of one key
const KEEP_MS = 7 * 86_400_000;

function shared() {
  try { const d = JSON.parse(fs.readFileSync(serverUseFile(), 'utf8')); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch { return {}; }
}

export function createUse({ now = () => Date.now() } = {}) {
  const born = now();
  const flights = new Map();
  const last = new Map();
  const wrote = new Map();
  let beat = null;
  const touch = (id) => {
    const t = now(); last.set(id, t);
    if (Math.abs(t - (wrote.get(id) ?? -Infinity)) < SHARE_MS) return;
    wrote.set(id, t);
    try { replaceFile(serverUseFile(), JSON.stringify({ ...Object.fromEntries(Object.entries(shared()).filter(([, at]) => Math.abs(t - at) < KEEP_MS)), [id]: t })); } catch { /* a full disk: this program still knows */ }
  };
  // A long answer counts as use for as long as it runs, for the other programs too.
  const beating = () => {
    const busy = [...flights].filter(([, n]) => n > 0).map(([id]) => id);
    for (const id of busy) touch(id);
    if (!busy.length) { clearInterval(beat); beat = null; }
  };
  return {
    touch,
    inFlight: (id) => flights.get(id) || 0,
    lastUsed(id) {
      const mine = last.get(id) ?? born, theirs = shared()[id];
      return typeof theirs === 'number' && theirs <= now() ? Math.max(mine, theirs) : mine;   // a time still to come was written with a wrong clock
    },
    /** A request started. Call the returned function once it is over (extra calls do nothing). */
    begin(id) {
      flights.set(id, (flights.get(id) || 0) + 1);
      touch(id);
      if (!beat) { beat = setInterval(beating, SHARE_MS); beat.unref?.(); }
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        flights.set(id, flights.get(id) - 1);
        touch(id);
      };
    }
  };
}
