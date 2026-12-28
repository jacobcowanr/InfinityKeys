import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LANGUAGES, LOCALE_KEY, TRANSLATIONS, normalizeLocale, readLocale, translate, writeLocale } from '../src/renderer/i18n.js';

test('normalizes supported variants and safely falls back to English', () => {
  for (const val of ['es', 'es-MX', ' ES_ES ']) assert.equal(normalizeLocale(val), 'es');
  for (const val of ['en-US', 'fr-FR', undefined, '', 'toString', '__proto__']) {
    assert.equal(normalizeLocale(val), 'en');
  }
  assert.equal(translate('es', 'Vault'), 'Bóveda');
  assert.equal(translate('es', 'Untranslated sentence'), 'Untranslated sentence');
  assert.equal(translate('es', 'constructor'), 'constructor');
  assert.equal(translate('xx', 'Vault'), 'Vault');
  assert.equal(translate('es', 'Context fit'), 'Según el contexto');
  assert.equal(translate('es', 'context-fit'), 'context-fit');
  assert.equal(translate('es', 'Rotation'), 'Rotación');
  assert.equal(translate('en', 'Add to vault'), 'Add to vault');
  assert.equal(translate('es', 'Add to vault'), 'Añadir a la bóveda');
  assert.equal(translate('es', 'Fallback chain'), 'Cadena de respaldo');
  assert.equal(translate('es', 'Budget period'), 'Periodo del presupuesto');
  assert.equal(translate('es', 'http://127.0.0.1:8790/v1'), 'http://127.0.0.1:8790/v1');
});

test('persists the normalized language and tolerates unavailable storage', () => {
  const entries = new Map();
  const storage = { getItem: k => entries.get(k), setItem: (k, v) => entries.set(k, v) };
  assert.equal(readLocale(storage), 'en');
  assert.equal(writeLocale(storage, 'es-AR'), 'es');
  assert.equal(entries.get(LOCALE_KEY), 'es');
  assert.equal(readLocale(storage), 'es');
  const denied = { getItem() { throw Error('disabled'); }, setItem() { throw Error('disabled'); } };
  assert.equal(readLocale(denied), 'en');
  assert.equal(writeLocale(denied, 'es'), 'es');
});

test('Canadian French persists with its region, accents, and safe fallback', () => {
  assert.equal(LANGUAGES['fr-CA'], 'Français (Canada)');
  const map = new Map();
  const storage = { setItem: (k, v) => map.set(k, v), getItem: k => map.get(k) };
  for (const value of ['fr', 'fr-CA', ' FR_ca ']) {
    assert.equal(writeLocale(storage, value), 'fr-CA');
    assert.equal(map.get(LOCALE_KEY), 'fr-CA');
    assert.equal(readLocale(storage), 'fr-CA');
  }
  const tr = key => translate(readLocale(storage), key);
  assert.equal(tr('Universal Key'), 'Clé universelle');
  assert.equal(tr('Save chain · 1 key'), 'Enregistrer la chaîne · 1 clé');
  assert.equal(tr('Save chain · {n} keys').replace('{n}', '3'), 'Enregistrer la chaîne · 3 clés');
  assert.equal(tr('Tools & Permissions'), 'Outils et autorisations');
  assert.equal(tr('Don’t allow'), 'Refuser');
  for (const key of ['constructor', '__proto__', 'Custom provider name']) assert.equal(tr(key), key);
});

test('Canadian French covers the Spanish catalog and preserves interpolation fields', () => {
  const fr = TRANSLATIONS['fr-CA'];
  const fields = s => (s.match(/\{[a-zA-Z0-9_]+\}|%s/g) || []).sort();
  for (const key of Object.keys(TRANSLATIONS.es)) {
    assert.ok(Object.hasOwn(fr, key) && fr[key].trim(), key);
    assert.deepEqual(fields(fr[key]), fields(key), key);
  }
});

test('Canadian French keeps one word per idea', () => {
  const banned = [
    [/phrases? secrètes?/i, 'phrase de passe'], [/clés? d’API|jetons? d’API/i, 'clé API, jeton API'],
    [/\brotation\b/i, 'renouvellement'], [/\bbascules?\b/i, 'basculement'], [/\binvites?\b/i, 'requête'],
    [/piste d’audit/i, 'journal d’audit'], [/mesures? de protection/i, 'garde-fous'], [/serveurs? liés?/i, 'serveurs associés'],
    [/moniteur d’agents|surveillance enregistré/i, 'suivi des agents'], [/itinéraire/i, 'route']
  ];
  for (const [key, text] of Object.entries(TRANSLATIONS['fr-CA'])) for (const [re, use] of banned) assert.doesNotMatch(text, re, `${key} (use: ${use})`);
});

test('Canadian French follows its own spacing and elision', () => {
  for (const [key, text] of Object.entries(TRANSLATIONS['fr-CA'])) {
    assert.doesNotMatch(text, /[ \u00a0\u202f][?!;](?=\s|$)/, `no space before ? ! ; in: ${key}`);
    assert.doesNotMatch(text, / :(?=\s|$)|« | »|[\d}] [%$]/, `needs a non-breaking space: ${key}`);
    assert.doesNotMatch(text, /[a-zà-ÿ]'[a-zà-ÿ]/i, `straight apostrophe: ${key}`);
    // "de OpenAI" is wrong and "d’Groq" is too, so a provider's name never follows "de".
    assert.doesNotMatch(text, /\b(de|que) \{(provider|actual|expected)\}/, `elision before a name: ${key}`);
  }
});

test('Canadian French says what the English says', () => {
  const tr = key => translate('fr-CA', key);
  assert.match(tr('An unchecked model on your own server may receive the prompt without a successful health check.'), /sans avoir/);
  assert.doesNotMatch(tr('Nous shows this list to anyone, so a model here may still need a plan. You find out when you use it.'), /^Nous publie/);
  assert.doesNotMatch(tr('This deletes the instance. Anything changed since the snapshot is lost. Snapshot from'), /\bdu$/);
  assert.notEqual(tr('Review all keys'), tr('Check all keys'));
  assert.notEqual(tr('Keys needing attention: {n} of {total}'), tr('Unchecked keys: {n} of {total}'));
  assert.equal(tr('Rotation'), 'Renouvellement');
  assert.match(tr('Set dates under Edit → Rotation. You get a Mac notification {n} days ahead.'), /Modifier → Renouvellement/);
});
