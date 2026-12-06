// Every passcode, passphrase and password field in Settings has a Show/Hide button, so you can check what you typed before saving.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/app.js'), 'utf8');

test('each settings password field is followed by its own Show button', () => {
  for (const id of ['appPass', 'vpOld', 'vpNew', 'vpNew2', 'exPass', 'exPass2', 'imPass', 'bkPass', 'netPass']) {
    const re = new RegExp(`<input type="password" id="${id}"[^>]*>\\$\\{pwShow\\('${id}'\\)\\}`);
    assert.match(js, re, `${id} has a Show button`);
  }
});

test('the Show button is a non-submitting button wired to togglePw', () => {
  assert.match(js, /const pwShow = \(id\) => `<button type="button" class="btn sm pw-show" data-act="togglePw" data-for="\$\{id\}" aria-pressed="false" aria-controls="\$\{id\}"/);
});

test('togglePw flips the field between password and text and updates the label', () => {
  const m = js.match(/case 'togglePw': \{([^\r\n]*)\}\r?\n/);
  assert.ok(m, 'togglePw case exists');
  const body = m[1];
  const field = { type: 'password', spellcheck: true, focused: false, focus() { this.focused = true; } };
  const btn = { dataset: { for: 'appPass' }, textContent: 'Show', title: '', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } };
  const run = new Function('b', 'document', 'tr', body);
  const doc = { getElementById: (id) => (id === 'appPass' ? field : null) };
  run(btn, doc, label => label);
  assert.equal(field.type, 'text'); assert.equal(btn.textContent, 'Hide'); assert.equal(btn.attrs['aria-pressed'], 'true');
  assert.equal(field.spellcheck, false, 'a shown passcode is never spell-checked');
  run(btn, doc, label => label);
  assert.equal(field.type, 'password'); assert.equal(btn.textContent, 'Show'); assert.equal(btn.attrs['aria-pressed'], 'false');
  assert.doesNotThrow(() => run({ ...btn, dataset: { for: 'missing' } }, doc, label => label));
});
