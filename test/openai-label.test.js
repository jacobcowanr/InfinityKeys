// Only real OpenAI keys are labelled OpenAI. A bare "sk-" is used by many providers.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let P, I;
before(async () => { tempHome(); P = await import('../src/core/providers.js'); I = await import('../src/core/importer.js'); });

const bare = 'sk-' + 'a1b2c3d4'.repeat(4);

test('a bare sk- key is NOT OpenAI', () => {
  assert.equal(P.detectProvider(bare), null);
  assert.equal(P.detectProvider('sk-' + 'Qw3rTy'.repeat(8)), null);
});

test("OpenAI's own shapes are OpenAI", () => {
  for (const k of ['sk-proj-' + 'Ab1_'.repeat(20), 'sk-svcacct-' + 'Ab1_'.repeat(20), 'sk-admin-' + 'Ab1_'.repeat(20), 'sk-' + 'a'.repeat(20) + 'T3BlbkFJ' + 'b'.repeat(20)]) {
    assert.equal(P.detectProvider(k), 'openai', k.slice(0, 12));
  }
});

test('other sk- providers keep their own labels', () => {
  assert.equal(P.detectProvider('sk-or-v1-' + 'a'.repeat(40)), 'openrouter');
  assert.equal(P.detectProvider('sk-ant-api03-' + 'a'.repeat(40)), 'anthropic');
});

test('importer still FINDS bare sk- keys, and names them from the variable name, else custom', () => {
  const pick = (t) => I.extractFromText(t, '.env').map(x => x.provider);
  assert.deepEqual(pick('DEEPSEEK_API_KEY=' + bare), ['deepseek']);
  assert.deepEqual(pick('COMET_API_KEY=sk-' + 'Qw3rTy'.repeat(8)), ['custom']);
  assert.deepEqual(pick('OPENAI_API_KEY=sk-proj-' + 'Ab1_'.repeat(20)), ['openai']);
  assert.deepEqual(pick('OPENAI_API_KEY=' + bare), ['openai'], 'the user named it OpenAI, so it stays');
  assert.equal(I.extractFromText('some note: ' + bare, 'n.txt').length, 1, 'a bare sk- key is still found (leak scan / pre-commit rely on it)');
});

test('provider data: only OpenAI lists sk- prefixes that are really its own', () => {
  const list = P.loadProviders().providers.filter(p => (p.keyPrefixes || []).includes('sk-'));
  assert.deepEqual(list.map(p => p.id), [], 'no provider claims a bare sk-');
});

test('an uploaded key is named from its own label, not prefixed with a provider name', async () => {
  const { Vault } = await import('../src/core/vault.js');
  const v = new Vault().init();
  const files = [{ name: 'keys.env', text: 'DEEPSEEK_API_KEY=' + bare + '\nGROQ_API_KEY=gsk_' + 'x1y2z3'.repeat(6) + '\nOPENAI_API_KEY=sk-proj-' + 'Ab1_'.repeat(20) + '\n' }, { name: 'notes.txt', text: 'sk-' + 'Qw3rTy'.repeat(8) }];
  const c = I.scanFiles(files, v).filter(x => x.kind === 'key');
  const by = Object.fromEntries(c.map(x => [x.provider, x.name]));
  assert.equal(by.deepseek, 'DEEPSEEK_API_KEY');
  assert.equal(by.groq, 'GROQ_API_KEY');
  assert.equal(by.openai, 'OPENAI_API_KEY');
  assert.ok(c.every(x => !/ · /.test(x.name)), 'no "Provider · label" names');
  const unnamed = c.find(x => x.provider === 'custom');
  assert.equal(unnamed.name, 'Key from notes.txt', 'unlabelled unknown key is named after its file, not a provider');
});
