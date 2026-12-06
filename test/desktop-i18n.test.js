import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LOCALE_KEY, normalizeLocale, readLocale, translate, writeLocale } from '../src/renderer/i18n.js';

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
