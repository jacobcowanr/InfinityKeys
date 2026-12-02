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

test('vendor names that merely contain host/model/port/base are keys; whole-word link and model fields are not', () => {
  const env = [
    'HOSTINGER_API_TOKEN=hstFAKEFAKEFAKEFAKEFAKEFAKEFAKE42',
    'MODELGO_API_KEY=mgo_live_FAKEFAKEFAKEFAKEFAKE42',
    'PORTKEY_API_KEY=pkFAKEFAKEFAKEFAKEFAKEFAKE42',
    'SUPABASE_SERVICE_ROLE_KEY=sbFAKEFAKEFAKEFAKEFAKEFAKE42',
    'HOST_KEY=hkFAKEFAKEFAKEFAKEFAKEFAKE42',
    'MODEL_NAME_KEY=mnFAKEFAKEFAKEFAKEFAKEFAKE42',
    'TOKEN_URL=tuFAKEFAKEFAKEFAKEFAKEFAKE42',
    'API_BASE_TOKEN=abFAKEFAKEFAKEFAKEFAKEFAKE42'
  ].join('\n');
  assert.deepEqual(names(env), ['HOSTINGER_API_TOKEN', 'MODELGO_API_KEY', 'PORTKEY_API_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);
  const json = JSON.stringify({ baseUrlToken: 'buFAKEFAKEFAKEFAKEFAKEFAKE42', modelApiKey: 'maFAKEFAKEFAKEFAKEFAKEFAKE42', hostingerApiKey: 'hiFAKEFAKEFAKEFAKEFAKEFAKE42' });
  assert.deepEqual(names(json, 'cfg.json'), ['hostingerApiKey']);
});

test('labels and table headers: Hostinger/ModelGo/Portal names import; host, model, URL and password columns do not', () => {
  const notes = [
    'Hostinger API key: hstFAKEFAKEFAKEFAKEFAKEFAKEFAKE42',
    'ModelGo API key: mgo_live_FAKEFAKEFAKEFAKEFAKE42',
    'Nous Portal API key: npFAKEFAKEFAKEFAKEFAKEFAKE42',
    'Host key: hkFAKEFAKEFAKEFAKEFAKEFAKE42',
    'Model API key: mkFAKEFAKEFAKEFAKEFAKEFAKE42',
    'Password key: pwFAKEFAKEFAKEFAKEFAKEFAKE42'
  ].join('\n');
  assert.deepEqual(names(notes, 'notes.txt'), ['Hostinger API key', 'ModelGo API key', 'Nous Portal API key']);
  const tsv = 'name\tAPI key\tPassword\nHostinger\thstFAKEFAKEFAKEFAKEFAKEFAKEFAKE42\tpwFAKEFAKEFAKEFAKEFAKEFAKE42\nModelGo\tmgo_live_FAKEFAKEFAKEFAKEFAKE42\t\n';
  const got = extractFromText(tsv, 'keys.tsv');
  assert.deepEqual(got.map(c => c.nameHint).sort(), ['Hostinger API key', 'ModelGo API key']);
  assert.ok(!got.some(c => c.value.startsWith('pwFAKE')), 'password column never imported');
});
