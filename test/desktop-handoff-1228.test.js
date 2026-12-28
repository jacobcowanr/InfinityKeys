// Appearance reset and custom colors, Leak Scan scope and coverage, and per-finding leak import. Temp folders only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tempHome } from './helpers.js';
import { normalizeAppearance, DEFAULT_APPEARANCE } from '../src/core/appearance.js';
import { Vault } from '../src/core/vault.js';
import * as leak from '../src/core/leakscan.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ik-handoff-'));
const FAKE = 'gsk_fakehandoff000000000000000000000000000000000000';
const FAKE2 = 'gsk_fakehandoff111111111111111111111111111111111111';

test('cleared appearance colors stay cleared after save, mode change and reopen', () => {
  tempHome();
  const v = new Vault().init();
  const save = (patch) => { const next = normalizeAppearance(patch, new Vault().getSettings().appearance); v.setAppearance(next); return next; };
  v.updateSettings({ reminderLeadDays: 11 });
  save({ theme: 'onyx' });
  save({ theme: 'dark', buttonColor: '#112233', linkColor: '#445566' });
  const reset = save({ buttonColor: null, linkColor: null });
  for (const a of [reset, new Vault().getSettings().appearance, save({ theme: 'light' })]) {
    assert.equal(a.buttonColor, undefined);
    assert.equal(a.linkColor, undefined);
    assert.equal(a.savedTheme, 'onyx');
  }
  assert.equal(new Vault().getSettings().reminderLeadDays, 11);
});

test('custom surface colors are validated, saved, cleared and leave base settings alone', () => {
  const keys = ['backgroundColor', 'sidebarColor', 'panelColor', 'textColor', 'borderColor'];
  const set = normalizeAppearance(Object.fromEntries(keys.map(k => [k, '#ABCDEF'])), { theme: 'dark' });
  for (const k of keys) assert.equal(set[k], '#abcdef', k);
  assert.equal(normalizeAppearance({ theme: 'light' }, set).panelColor, '#abcdef', 'kept across mode changes');
  const cleared = normalizeAppearance(Object.fromEntries(keys.map(k => [k, null])), set);
  assert.deepEqual(cleared, { ...DEFAULT_APPEARANCE, theme: 'dark' });
  for (const k of keys) for (const bad of ['red', '#fff', 'url(x)', ['#ffffff']]) assert.throws(() => normalizeAppearance({ [k]: bad }), /hex color/, `${k} ${bad}`);
});

test('the colorblind flag is independent of the base mode', () => {
  const on = normalizeAppearance({ colorblind: true }, { theme: 'light' });
  assert.equal(on.theme, 'light');
  assert.equal(on.colorblind, true);
  assert.equal(normalizeAppearance({ theme: 'dark' }, on).colorblind, true);
  const off = normalizeAppearance({ colorblind: false }, on);
  assert.equal(off.theme, 'light');
  assert.ok(!('colorblind' in off));
});

test('editable roots never include the iCloud folder, and the checkbox alone controls it', () => {
  const home = temp(); tempHome();
  const ic = leak.ICLOUD_OBSIDIAN(home);
  fs.mkdirSync(ic, { recursive: true });
  const extra = path.join(home, 'extra');
  const v = new Vault().init();
  const run = (roots, includeICloud) => {
    const s = leak.scanScope({ roots, includeICloud }, v.getSettings().leakScan, { home });
    v.updateSettings({ leakScan: s.save });
    return s.roots.map(r => r.path);
  };
  const editable = () => leak.editableRoots(new Vault().getSettings().leakScan, { home }).map(r => r.path);
  assert.ok(run([extra], true).includes(ic));
  assert.ok(!editable().includes(ic));
  assert.ok(!run(editable().map(p => ({ path: p })), false).includes(ic));
  assert.ok(!editable().includes(ic));
  // Saved by the earlier build: the folder was persisted as if the user had typed it.
  v.updateSettings({ leakScan: { folders: [{ path: ic }, { path: extra }], includeICloud: false } });
  assert.ok(!editable().includes(ic));
});

test('scope: tilde, strings and objects normalize and deduplicate; empty is refused', () => {
  const home = temp();
  const s = leak.scanScope({ roots: ['~/a', { path: path.join(home, 'a') }, { path: '~/a/' }, { path: '~', dotfilesOnly: true }] }, {}, { home });
  assert.deepEqual(s.roots, [{ path: path.join(home, 'a') }, { path: home, dotfilesOnly: true }]);
  assert.deepEqual(s.save.folders, s.roots);
  assert.throws(() => leak.scanScope({ roots: [] }, {}, { home }), /at least one folder/);
  assert.throws(() => leak.scanScope({ roots: ['  '], includeICloud: true }, {}, { home }), /at least one folder/);
  assert.deepEqual(leak.scanScope({}, {}, { home }).roots, [{ path: path.join(home, 'Projects') }]);
});

test('scanForLeaks refuses an explicit empty list instead of scanning the defaults', async () => {
  tempHome();
  const real = process.env.HOME;
  process.env.HOME = temp();   // a regression here must not walk the real home folder
  try { await assert.rejects(leak.scanForLeaks({ roots: [] }), /at least one folder/); } finally { process.env.HOME = real; }
});

test('scan stats report missing and unreadable folders, truncation and git failures', async () => {
  tempHome();
  const dir = temp();
  fs.writeFileSync(path.join(dir, 'a.env'), 'A=1'); fs.writeFileSync(path.join(dir, 'b.env'), 'B=1');
  const clean = (await leak.scanForLeaks({ roots: [dir] })).stats;
  assert.equal(clean.incomplete, false);
  const missing = path.join(dir, 'nope');
  const m = (await leak.scanForLeaks({ roots: [dir, missing] })).stats;
  assert.deepEqual(m.unreadable, [{ path: missing, reason: 'ENOENT' }]);
  assert.equal(m.incomplete, true);
  const t = (await leak.scanForLeaks({ roots: [dir], maxFiles: 1 })).stats;
  assert.equal(t.truncated, true);
  assert.equal(t.incomplete, true);
  assert.equal((await leak.scanForLeaks({ roots: [dir], maxFiles: 2 })).stats.truncated, false, 'exactly at the limit is complete');
  fs.mkdirSync(path.join(dir, '.git'));
  const g = (await leak.scanForLeaks({ roots: [dir], includeGitHistory: true })).stats;
  assert.equal(g.gitFailures.length, 1);
  assert.equal(g.gitFailures[0].repo, dir);
  assert.equal(g.incomplete, true);
});

test('an unreadable subfolder is reported', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  tempHome();
  const dir = temp(); const locked = path.join(dir, 'locked');
  fs.mkdirSync(locked); fs.chmodSync(locked, 0);
  try {
    const { stats } = await leak.scanForLeaks({ roots: [dir] });
    assert.deepEqual(stats.unreadable.map(u => u.path), [locked]);
  } finally { fs.chmodSync(locked, 0o700); }
});

test('import reports each finding, updates counts and returns no secrets', async () => {
  tempHome();
  const dir = temp();
  fs.writeFileSync(path.join(dir, 'one.env'), `GROQ_API_KEY=${FAKE}\n`);
  fs.writeFileSync(path.join(dir, 'two.env'), `GROQ_API_KEY=${FAKE}\n`);
  fs.writeFileSync(path.join(dir, 'three.env'), `GROQ_API_KEY=${FAKE2}\n`);
  const v = new Vault().init();
  const { findings } = await leak.scanForLeaks({ roots: [dir], vault: v });
  const [one, two] = findings.filter(f => f.value === FAKE);
  const other = findings.find(f => f.value === FAKE2);
  const r = leak.importFindings(v, findings, [one.id, two.id, 999], { nameFor: () => 'Groq' });
  assert.equal(r.added.length, 1);
  assert.deepEqual(r.imported, [{ id: one.id, vaultKey: r.added[0].name }]);
  assert.deepEqual(r.failed.map(f => f.id), [two.id, 999]);
  assert.match(r.failed[0].error, /already in the vault/);
  assert.deepEqual(r.updated, [one, two].map(f => ({ id: f.id, vaultKey: r.added[0].name })), 'every copy of the stored value is marked');
  assert.deepEqual(r.counts, { findings: 3, inVault: 2, notInVault: 1 });
  assert.ok(!other.vaultKey);
  const { added, ...publicPart } = r;
  const text = JSON.stringify(publicPart);
  assert.ok(!text.includes(FAKE) && !text.includes(one.hash));
});

test('an import error never carries the secret', () => {
  const findings = [{ id: 1, value: FAKE, hash: 'h', file: '/x', line: 1, provider: 'groq', vaultKey: null }];
  const vault = { read: () => ({ chain: [] }), addKey: () => { throw new Error(`rejected ${FAKE}`); } };
  const r = leak.importFindings(vault, findings, [1]);
  assert.ok(!JSON.stringify(r).includes(FAKE));
  assert.equal(findings[0].vaultKey, null, 'the row stays retryable');
});

test('a saved iCloud folder is not scanned by the defaults while the checkbox is off', () => {
  const home = temp();
  const ic = leak.ICLOUD_OBSIDIAN(home);
  const paths = (opts) => leak.defaultRoots(opts, { home, exists: () => true }).map(r => r.path);
  assert.ok(!paths({ folders: [{ path: ic }], includeICloud: false }).includes(ic));
  assert.ok(paths({ folders: [{ path: ic }], includeICloud: true }).includes(ic));
});
