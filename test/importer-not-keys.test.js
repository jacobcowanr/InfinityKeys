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

test('a token or key name that ends in LABEL/NAME/DESCRIPTION/TYPE/SCOPES/EXPIRY describes the key; it is not one', () => {
  const env = [
    'GITHUB_TOKEN=ghFAKEFAKEFAKEFAKEFAKEFAKEFAKE42',
    'GITHUB_TOKEN_LABEL=infinitykeys-laptop-2026',
    'GITHUB_TOKEN_NAME=infinitykeys laptop token',
    'OPENAI_API_KEY_DESCRIPTION=personal key for agents',
    'SLACK_TOKEN_TYPE=bot-user-oauth-token',
    'GITHUB_TOKEN_SCOPES=repo,workflow,read:org',
    'GITHUB_TOKEN_EXPIRY=2027-01-01T00:00:00Z',
    'GITHUB_TOKEN_CREATED=2026-12-01T00:00:00Z'
  ].join('\n');
  assert.deepEqual(names(env), ['GITHUB_TOKEN']);
  const json = JSON.stringify({ apiKey: 'akFAKEFAKEFAKEFAKEFAKEFAKE42', apiKeyLabel: 'infinitykeys-laptop-2026', tokenScopes: 'repo,workflow,read:org' });
  assert.deepEqual(names(json, 'cfg.json'), ['apiKey']);
  const notes = [
    'Token label: infinitykeys-laptop-2026',
    'API key name: infinitykeys-laptop-2026',
    'Labelbox API key: lbFAKEFAKEFAKEFAKEFAKEFAKE42'
  ].join('\n');
  assert.deepEqual(names(notes, 'notes.txt'), ['Labelbox API key']);
});

test('a camelCase name ending in Label/Name/Description/Type/Scopes/Expiry in a plain-text note describes a key; it is not one', () => {
  const notes = [
    'apiKeyLabel=infinitykeys-laptop-FAKE-2026',
    'apiKeyLabel: Work-laptop-key-FAKE',
    'tokenName = deploy-token-FAKE-2026',
    'apiKeyDescription: personal-key-for-agents-FAKE',
    'openaiKeyType: project-scoped-FAKE-key',
    'tokenScopes: repo,workflow,read:org,FAKE',
    'githubTokenExpiry: 2027-01-01T00:00:00Z',
    'apiKeyCreatedAt: 2026-12-01T00:00:00Z',
    'apiKeyNotes: rotate-every-90-days-FAKE',
    // Real keys under camelCase names still import, including brand names that merely contain a descriptive word.
    'apiKey: akFAKEFAKEFAKEFAKEFAKEFAKE42',
    'openaiKey = okFAKEFAKEFAKEFAKEFAKEFAKE42',
    'hostingerApiKey: hiFAKEFAKEFAKEFAKEFAKEFAKE42',
    'labelboxApiKey: lbFAKEFAKEFAKEFAKEFAKEFAKE42'
  ].join('\n');
  assert.deepEqual(names(notes, 'notes.txt'), ['apiKey', 'hostingerApiKey', 'labelboxApiKey', 'openaiKey']);
  // A known key shape is still found even when it sits under a descriptive name.
  const shaped = extractFromText('apiKeyLabel: gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1234', 'notes.txt');
  assert.deepEqual(shaped.map(c => c.value), ['gsk_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE1234']);
});
