import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let normalizeSecret, extractFromText, scanFiles, publicCandidate, Vault;
before(async () => {
  tempHome();
  ({ normalizeSecret, extractFromText, scanFiles, publicCandidate } = await import('../src/core/importer.js'));
  ({ Vault } = await import('../src/core/vault.js'));
});

const GEMINI = 'AIzaSy' + 'A'.repeat(33);   // 39 chars, valid shape

test('normalizeSecret repairs common formatting mistakes', () => {
  const cases = [
    ['  "gsk_abcdefghijklmnopqrstuvwxyz012345"  ', 'gsk_abcdefghijklmnopqrstuvwxyz012345', 'removed quotes'],
    ['Bearer sk-ant-api03-abcdefghijklmnopqrstu', 'sk-ant-api03-abcdefghijklmnopqrstu', 'removed "Bearer" prefix'],
    ['Authorization: Bearer gsk_abcdefghijklmnop1234', 'gsk_abcdefghijklmnop1234', 'removed header name'],
    ['export GROQ_API_KEY=gsk_abcdefghijklmnop1234', 'gsk_abcdefghijklmnop1234', 'removed variable name'],
    ['gsk_abcdefghij\nklmnopqrst1234', 'gsk_abcdefghijklmnopqrst1234', 'joined line breaks / removed spaces'],
    ['gsk_abc​defghijklmnopqrst1234', 'gsk_abcdefghijklmnopqrst1234', 'removed invisible characters'],
    ['“tvly-abcdefghijklmnop1234”,', 'tvly-abcdefghijklmnop1234', 'removed quotes'],
    ['sk–or–v1-abcdefghijklmnopqrstu', 'sk-or-v1-abcdefghijklmnopqrstu', 'replaced fancy dashes with -'],
    ['GSK-abcdefghijklmnopqrstuvwxyz0123', 'gsk_abcdefghijklmnopqrstuvwxyz0123', 'fixed prefix "GSK-" → "gsk_"'],
    ['SK_OR_v1_abcdefghijklmnopqrstuvwx', 'sk-or-v1_abcdefghijklmnopqrstuvwx', 'fixed prefix "SK_OR_" → "sk-or-"'],
    ['gsk_gsk_abcdefghijklmnopqrstuvwxyz', 'gsk_abcdefghijklmnopqrstuvwxyz', 'removed doubled "gsk_" prefix'],
    ['<AIzaSyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA>', GEMINI, 'removed brackets']
  ];
  for (const [input, want, fix] of cases) {
    const r = normalizeSecret(input);
    assert.equal(r.value, want, `value for ${JSON.stringify(input)}`);
    assert.ok(r.fixes.includes(fix), `fix "${fix}" for ${JSON.stringify(input)} — got ${JSON.stringify(r.fixes)}`);
  }
  assert.deepEqual(normalizeSecret('gsk_cleanalreadyabcdefghijk').fixes, [], 'clean keys are left alone');
  assert.deepEqual(normalizeSecret('sk_live_abcdefghijklmnopqrstu').fixes, [], 'stripe sk_ is not "fixed" to sk-');
  assert.equal(normalizeSecret('dGVzdA==abcdefghijklmnop').value, 'dGVzdA==abcdefghijklmnop', 'base64 padding kept');
});

test('normalizeSecret flags placeholders and bad shapes', () => {
  assert.equal(normalizeSecret('your-api-key-here').placeholder, true);
  assert.equal(normalizeSecret('sk-...').placeholder, true);
  assert.equal(normalizeSecret('<YOUR_KEY>').placeholder, true);
  assert.match(normalizeSecret('AIzaSyShort123456789').warnings.join(), /39 characters/);
  assert.match(normalizeSecret('abc123').warnings.join(), /short/);
  assert.equal(normalizeSecret(GEMINI).warnings.length, 0);
});

const ENV = `# Production keys
export GROQ_API_KEY="gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD"
OPENAI_API_KEY='sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345'
GEMINI_API_KEY=${GEMINI}
ANTHROPIC_API_KEY = Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz,
OPENROUTER_KEY=SK_OR_v1_abcdefghijklmnopqrstuvwx
TAVILY_API_KEY=“tvly-abcdefghijklmnop1234”
MISTRAL_API_KEY=abcd1234efgh5678ijkl9012mnop3456
DATABASE_URL=postgres://user:pass@localhost:5432/db
OPENAI_MODEL=gpt-4.1-mini
STRIPE_KEY=your-api-key-here
# HF_TOKEN=hf_abcdefghijklmnopqrstuvwxyz12
Note to self: my cerebras key is csk-abcdefghijklmnopqrstuvwx1234 thanks.
gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD
`;

test('extracts, identifies and repairs keys from a messy .env file', () => {
  const found = extractFromText(ENV, '.env');
  const by = Object.fromEntries(found.map(c => [c.provider, c]));
  assert.equal(by.groq.value, 'gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD');
  assert.equal(by.openai.value, 'sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz012345');
  assert.equal(by.google.value, GEMINI);
  assert.equal(by.anthropic.value, 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz');
  assert.ok(by.anthropic.fixes.includes('removed "Bearer" prefix'));
  assert.equal(by.openrouter.value, 'sk-or-v1_abcdefghijklmnopqrstuvwx');
  assert.equal(by.tavily.value, 'tvly-abcdefghijklmnop1234');
  assert.equal(by.mistral.value, 'abcd1234efgh5678ijkl9012mnop3456', 'provider from the variable name');
  assert.equal(by.mistral.confidence, 'medium');
  assert.equal(by.cerebras.value, 'csk-abcdefghijklmnopqrstuvwx1234', 'found inside free text');
  assert.ok(by.huggingface.warnings.some(w => /commented/.test(w)));
  assert.ok(found.find(c => c.placeholder), 'placeholder detected');
  assert.ok(!found.some(c => /postgres|gpt-4/.test(c.value)), 'URLs and models are ignored');
  assert.equal(found.filter(c => c.provider === 'groq').length, 1, 'duplicates collapsed');
});

test('joins keys wrapped across lines without swallowing the next variable', () => {
  const found = extractFromText('CEREBRAS_KEY=csk-abcdefghijk\nlmnopqrstuvwxyz12\nNEXT_VAR=1\nGROQ_API_KEY=gsk_abcdefghijklmnopqrst\nOTHER=2', '.env');
  const c = found.find(x => x.provider === 'cerebras');
  assert.equal(c.value, 'csk-abcdefghijklmnopqrstuvwxyz12');
  assert.ok(c.fixes.includes('joined line breaks / removed spaces'));
  assert.equal(found.find(x => x.provider === 'groq').value, 'gsk_abcdefghijklmnopqrst');
});

test('extracts keys from JSON (e.g. an MCP config)', () => {
  const json = JSON.stringify({ mcpServers: { x: { env: { GROQ_API_KEY: 'gsk_jsonkeyabcdefghijklmnop', OTHER_SECRET: 'zzzzzzzzzzzzzzzzzzzz', BASE_URL: 'https://x' } } } });
  const found = extractFromText(json, 'config.json');
  assert.equal(found.length, 2);
  assert.equal(found.find(c => c.provider === 'groq').source.line, 'mcpServers.x.env.GROQ_API_KEY');
});

test('scanFiles marks vault duplicates and never exposes secrets in the public view', () => {
  const v = new Vault().init();
  v.addKey({ name: 'existing', provider: 'groq', secret: 'gsk_abcdefghijklmnopqrstuvwxyz0123456789ABCD' });
  const c = scanFiles([{ name: '.env', text: ENV }, { name: 'bin', text: 'a\u0000b' }], v);
  const groq = c.find(x => x.provider === 'groq');
  assert.equal(groq.duplicateOf, 'existing');
  assert.equal(groq.selected, false);
  assert.equal(c.find(x => x.placeholder).selected, false);
  const pub = c.map(publicCandidate);
  assert.ok(!JSON.stringify(pub).includes('abcdefghijklmnopqrstuvwxyz0123456789ABCD'));
});
