// Reminders count days on the calendar, as people do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

tempHome();
const { dueKeys, reminderText } = await import('../src/core/reminders.js');
const at = (day, hour) => new Date(2027, 5, day, hour).getTime();
const key = { id: 'a', name: 'Groq', provider: 'groq', expiresAt: new Date(2027, 5, 10, 12).toISOString() };   // the app saves the chosen day as noon
const say = (now, k = key) => dueKeys([k], { now, leadDays: 30 }).map(r => `${reminderText(r)} ${r.daysLeft} ${r.overdue}`)[0];

test('a key that expires on 10 June', () => {
  for (const h of [0, 9, 13, 23]) {
    assert.equal(say(at(8, h)), 'Groq expires in 2 days 2 false'); assert.equal(say(at(9, h)), 'Groq expires tomorrow 1 false');
    assert.equal(say(at(10, h)), 'Groq expires today 0 false'); assert.equal(say(at(11, h)), 'Groq has expired -1 true');
  }
});
test('a rotation that falls due', () => {
  const k = { id: 'b', name: 'Groq', provider: 'groq', rotateEveryDays: 30, rotatedAt: new Date(2027, 4, 11, 17).toISOString() };
  assert.equal(say(at(10, 9), k), 'Groq is due for rotation today 0 false'); assert.equal(say(at(11, 9), k), 'Groq is overdue for rotation -1 true');
});
test('the night the clocks change is still one day', () => {
  for (const [m, d] of [[2, 14], [10, 7], [2, 28], [9, 31]]) for (const h of [0, 23]) {
    const k = { ...key, expiresAt: new Date(2027, m, d + 1, 12).toISOString() };
    assert.equal(dueKeys([k], { now: new Date(2027, m, d, h).getTime(), leadDays: 30 })[0].daysLeft, 1, `${m + 1}/${d} ${h}h`);
  }
});
test('a date without a time means that day, in every time zone', () => {
  const k = { ...key, expiresAt: '2027-06-10' };   // as an agent or an import may save it
  assert.equal(say(at(9, 20), k), 'Groq expires tomorrow 1 false'); assert.equal(say(at(10, 20), k), 'Groq expires today 0 false'); assert.equal(say(at(11, 1), k), 'Groq has expired -1 true');
});
