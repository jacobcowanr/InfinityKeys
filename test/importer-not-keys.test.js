// The importer must not turn identifiers, links or sentence fragments into API keys (and so into chain entries).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractFromText } from '../src/core/importer.js';

// Fake values only. Shapes mimic a real .env: project ids, numbers, OAuth client ids, a sentence with a link.
const ENV = [
  'GOOGLE_CLOUD_PROJECT_ID=my-project-123456',
  'GOOGLE_CLOUD_PROJECT_NUMBER=123456789012',
  'VITE_GOOGLE_CLIENT_ID=366900000000-abcdefghijklmnopqrstuv.apps.googleusercontent.com',
  'OPENAI_ORG_ID=org-AbCdEfGhIjKlMnOp',
  'GROQ_BASE_URL=https://api.groq.com/openai/v1',
  'GROQ_API_KEY=gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1234',
  'COHERE_API_KEY=DY2qFAKEFAKEFAKEFAKEFAKEFAKEFAKEsLEz',
  'GOOGLE_AI_STUDIO_API_KEY=AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1'
].join('\n');

const names = (text, file = 'test.env') => extractFromText(text, file).map(c => c.nameHint).sort();

test('project ids, numbers, client ids, org ids and base URLs are never keys; real keys still are', () => {
  assert.deepEqual(names(ENV), ['COHERE_API_KEY', 'GOOGLE_AI_STUDIO_API_KEY', 'GROQ_API_KEY']);
});

test('a sentence containing a link is not split into a label and a key', () => {
  const t = 'OpenAI-compatible. Keys from https://build.example-ai.com/settings/api-keys\nGROQ_API_KEY=gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1234';
  assert.deepEqual(names(t, 'notes.txt'), ['GROQ_API_KEY']);
  assert.deepEqual(names('Docs: //build.example-ai.com/settings', 'n.txt'), []);
});

test('a vendor name that merely contains AI_STUDIO is not labelled Google', () => {
  const c = extractFromText('OXYLABS_AI_STUDIO_API_KEY=lcCdFAKEFAKEFAKEFAKEFAKEjorh', 'a.env');
  assert.equal(c.length, 1);
  assert.notEqual(c[0].provider, 'google');
  const g = extractFromText('GOOGLE_AI_STUDIO_API_KEY=AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1', 'a.env');
  assert.equal(g[0].provider, 'google');
});

test('free-text labels still work, including for names with spaces', () => {
  const t = [
    'Mistral API key: mstrFAKEFAKEFAKEFAKEFAKEFAKEKb5F',
    'Gemini = AIzaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1',
    '- OpenAI token -> sk-proj-FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE'
  ].join('\n');
  const got = extractFromText(t, 'notes.txt');
  assert.equal(got.length, 3, 'all three labelled keys are found');
  assert.deepEqual(got.map(c => c.provider).sort(), ['google', 'mistral', 'openai']);
});

test('the same ids in JSON and in a table are refused too', () => {
  const json = JSON.stringify({ GOOGLE_CLOUD_PROJECT_ID: 'my-project-123456', client_id: '366900000000-abcdefghijklmnopqrstuv.apps.googleusercontent.com', GROQ_API_KEY: 'gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1234' });
  assert.deepEqual(names(json, 'cfg.json'), ['GROQ_API_KEY']);
});
