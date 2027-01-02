// Expiry and rotation reminders. Each key may have expiresAt (a date) and
// rotateEveryDays (rotate N days after rotatedAt/createdAt).
import fs from 'node:fs';
import { keyPageFor } from './providers.js';
import { remindersStateFile } from './paths.js';
import { isRetired } from './lifecycle.js';

const DAY = 24 * 3600 * 1000;

/** Days on the local calendar from a to b. The clock time doesn't count, and a day is a day when the clocks change too. */
function calendarDays(a, b) {
  const day = (t) => { const d = new Date(t); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  return Math.round((day(b) - day(a)) / DAY);
}

/** Keys due within leadDays (or overdue), soonest first. */
export function dueKeys(keys, { now = Date.now(), leadDays = 7 } = {}) {
  const out = [];
  for (const k of keys) {
    if (isRetired(k)) continue;   // no expiry / rotation reminders for superseded or revoked keys
    const items = [];
    if (k.expiresAt && !Number.isNaN(Date.parse(k.expiresAt))) items.push({ kind: 'expires', dueAt: Date.parse(k.expiresAt),
      ...(/^\d{4}-\d{2}-\d{2}$/.test(k.expiresAt) ? { day: Date.parse(`${k.expiresAt}T12:00:00`) } : {}) });   // a date alone is that day here, not midnight in London
    if (Number(k.rotateEveryDays) > 0) {
      const base = Date.parse(k.rotatedAt || k.createdAt || '') || now;
      items.push({ kind: 'rotate', dueAt: base + Number(k.rotateEveryDays) * DAY });
    }
    for (const it of items) {
      const daysLeft = calendarDays(now, it.day ?? it.dueAt);
      if (daysLeft <= leadDays) {
        out.push({ id: k.id, name: k.name, provider: k.provider, kind: it.kind, dueAt: new Date(it.dueAt).toISOString(),
          daysLeft, overdue: daysLeft < 0, keyPageUrl: keyPageFor(k) });
      }
    }
  }
  return out.sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
}

export function reminderText(r) {
  const what = r.kind === 'expires' ? 'expires' : 'is due for rotation';
  if (r.overdue) return `${r.name} ${r.kind === 'expires' ? 'has expired' : 'is overdue for rotation'}`;
  return `${r.name} ${what} ${r.daysLeft <= 0 ? 'today' : r.daysLeft === 1 ? 'tomorrow' : `in ${r.daysLeft} days`}`;
}

/** Which reminders haven't been notified today (one notification per key and kind per day). Marks them as sent. */
export function takeUnnotified(reminders, { now = Date.now() } = {}) {
  let state = {};
  try { state = JSON.parse(fs.readFileSync(remindersStateFile(), 'utf8')); } catch {}
  const today = new Date(now).toLocaleDateString('en-CA');
  const fresh = reminders.filter(r => state[`${r.id}:${r.kind}`] !== today);
  for (const r of fresh) state[`${r.id}:${r.kind}`] = today;
  try { fs.writeFileSync(remindersStateFile(), JSON.stringify(state), { mode: 0o600 }); } catch {}
  return fresh;
}
