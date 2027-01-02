// What the Remote connections panel says in each state. The clicks are covered in test/ui.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linkDialog, remotePanel } from '../src/renderer/remote-connections.js';
import { TRANSLATIONS } from '../src/renderer/i18n.js';
import { LIGHT_THEMES } from '../src/core/appearance.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ctx = { esc, tr: t => t, ago: () => 'just now' };
const C = (over = {}) => ({ id: 'c_1', name: 'Composio', redirectHost: 'client.example.com', access: 'view', createdAt: '', lastUsedAt: null, linked: true, ...over });
const panel = (over = {}) => remotePanel({ on: true, viewWhileLocked: false, connections: [C()], status: 'online', lost: [], pending: null, profile: 'Work', ...over }, ctx);

test('each state is told apart', () => {
  const says = status => panel({ status }).replace(/<[^>]+>/g, ' ');
  const all = ['connecting', 'online', 'waiting', 'unlinked'].map(says); assert.equal(new Set(all).size, 4);
  assert.match(says('unlinked'), /This computer is no longer linked\. Remove these connections, then connect again\./); assert.match(says('waiting'), /keeps trying/);
});
test('nothing connected: how to start, and no switches for nothing', () => {
  const html = panel({ connections: [], status: 'off' }); assert.match(html, /Nothing is connected\. Start from Composio, Claude or another app that supports remote MCP\./);
  assert.doesNotMatch(html, /remoteOn|remoteLocked|removeAll/); assert.match(html, /Enter a request code/);
});
test('a connection says who, where, what and when', () => {
  assert.match(panel(), /Not used yet/); assert.match(panel({ connections: [C({ lastUsedAt: '2026-12-31T00:00:00Z' })] }), /Last used: just now/);
  assert.match(panel({ connections: [C({ access: 'manage' })] }), /View and ask/); assert.match(panel({ connections: [C({ redirectHost: '127.0.0.1:5000' })] }), /An app on this computer/);
  assert.match(panel({ connections: [C({ redirectHost: '127.0.0.1.evil.example' })] }), /127\.0\.0\.1\.evil\.example/);
  assert.match(panel({ connections: [C({ linked: false })] }), /not finished/i); assert.match(panel({ lost: ['c_1'] }), /No longer linked/);
});
test('the window warns about a request someone else started, before the choice', () => {
  const own = 'Connect only if you just started this yourself. If someone sent you here, choose Cancel.';
  const html = linkDialog({ clientName: 'Composio', redirectHost: 'client.example.com', redirectIsLoopback: false, mayManage: true, profile: 'Work', turnsOn: false }, ctx);
  assert.ok(html.includes(own)); assert.ok(html.indexOf(own) < html.indexOf('name="access"')); for (const lang of ['es', 'fr-CA']) assert.ok(TRANSLATIONS[lang][own], lang);
});
test('“An app on this computer” comes from the address itself, never from the relay’s word', () => {
  const dialog = (over) => linkDialog({ clientName: 'Composio', redirectHost: 'client.example.com', mayManage: true, profile: 'Work', turnsOn: false, ...over }, ctx);
  assert.match(dialog({ redirectHost: '127.0.0.1:5000', redirectIsLoopback: false }), /<b>An app on this computer<\/b>/);
  assert.match(dialog({ redirectHost: 'localhost:8787', redirectIsLoopback: false }), /<b>An app on this computer<\/b>/);
  const far = dialog({ redirectHost: 'evil.example', redirectIsLoopback: true });
  assert.doesNotMatch(far, /An app on this computer/); assert.match(far, /<b>evil\.example<\/b>/);
  assert.doesNotMatch(dialog({ redirectHost: '127.0.0.1.evil.example', redirectIsLoopback: true }), /An app on this computer/);
});
test('the connect window says when view-only calls are still answered while locked', () => {
  const dialog = (over) => linkDialog({ clientName: 'Composio', redirectHost: 'client.example.com', mayManage: true, profile: 'Work', turnsOn: false, ...over }, ctx);
  const off = dialog({ lockedAnswers: false }), on = dialog({ lockedAnswers: true });
  assert.doesNotMatch(off, /View-only calls are still answered while InfinityKeys is locked/);
  const note = 'View-only calls are still answered while InfinityKeys is locked. This app can then see key names, health and usage. Changes always wait until you unlock.';
  assert.ok(on.includes(note)); assert.ok(on.indexOf(note) < on.indexOf('name="access"'), 'said before the choice');
  for (const lang of ['es', 'fr-CA']) assert.ok(TRANSLATIONS[lang][note], lang);
});
test('names and addresses are escaped everywhere', () => {
  const bad = '"><script>x</script>'; assert.doesNotMatch(panel({ connections: [C({ id: bad, name: bad, redirectHost: bad })] }), /<script>/);
  assert.doesNotMatch(linkDialog({ requestId: '0123456789', clientName: bad, redirectHost: bad, redirectIsLoopback: false, mayManage: true, profile: bad }, ctx), /<script>/);
});
test('the panel is called what the relay’s page tells people to look for', () => { for (const t of ['Remote connections', 'Enter a request code']) assert.match(panel(), new RegExp(t)); });
test('steel and carbon are for dark themes; every light theme keeps its own colors', () => {
  const css = fs.readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8'), rule = /:root:not\(([^)]*)\) \.steel \{/.exec(css);
  assert.ok(rule); assert.deepEqual([...rule[1].matchAll(/data-theme="([\w-]+)"/g)].map(m => m[1]).sort(), [...LIGHT_THEMES].sort());
});
test('everything a connection request can answer has Spanish and French', () => {
  const missing = [];
  for (const f of ['relay-connector', 'remote-access']) for (const m of fs.readFileSync(new URL(`../src/main/${f}.js`, import.meta.url), 'utf8').matchAll(/'([A-Z][^'\n]* [^'\n]* [^'\n]*[.!?])'/g))
    if (m[1] !== 'InfinityKeys was locked.') for (const l of ['es', 'fr-CA']) if (!TRANSLATIONS[l][m[1]]) missing.push(`${l}: ${m[1]}`);   // that one goes to the agent, not the screen
  for (const why of ['connect an app to InfinityKeys', 'turn on remote connections', 'answer remote connections while InfinityKeys is locked']) for (const l of ['es', 'fr-CA']) if (!TRANSLATIONS[l][why]) missing.push(`${l}: ${why}`);
  assert.deepEqual(missing, []);
});
test('and so does everything on the screen itself, also what goes through a table', () => {
  const missing = [], src = fs.readFileSync(new URL('../src/renderer/remote-connections.js', import.meta.url), 'utf8').split('\n').filter(l => !/^\s*(\/\/|\/?\*)/.test(l)).join('\n');
  const texts = [...src.matchAll(/'([A-Z][^'\n]*[a-z][^'\n]*)'/g)].map(m => m[1]).filter(t => t !== 'Cancelled'); assert.ok(texts.length > 40, String(texts.length));
  for (const t of texts) for (const l of ['es', 'fr-CA']) if (!Object.hasOwn(TRANSLATIONS[l], t)) missing.push(`${l}: ${t}`);
  assert.deepEqual(missing, []);
});
