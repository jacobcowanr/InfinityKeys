// Text made to be slow to check. All of this runs on the thread that answers every request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

tempHome();
const { applyGuardrails } = await import('../src/core/guardrails.js');
const { groupCloudVars } = await import('../src/core/cloud.js');
const { extractFromText, normalizeSecret } = await import('../src/core/importer.js');
const LIMIT = 400;   // ms; each of these took seconds, and four times as long for twice the text
const quick = (name, fn) => { const t = performance.now(); fn(); const ms = Math.round(performance.now() - t); assert.ok(ms < LIMIT, `${name}: ${ms} ms`); };
const prompt = content => applyGuardrails({ messages: [{ role: 'user', content }] }, { secrets: 'redact', pii: 'redact', injection: 'log' });
const gap = ' '.repeat(10_000);

prompt('hello'); extractFromText('A=1', 'a.txt');   // warm-up: the provider list is read once
for (const [name, text] of Object.entries({
  'key starts without an end': '-----BEGIN PRIVATE KEY-----'.repeat(10_000), 'one start, then a lot of text': `-----BEGIN PRIVATE KEY-----${'a b-c\n'.repeat(200_000)}`,
  'half starts': '-----BEGIN A'.repeat(40_000), dashes: '-'.repeat(500_000), spaces: `ignore${gap}all${gap}x`, addresses: 'a@a.'.repeat(50_000), digits: '1 '.repeat(200_000)
})) test(`guardrails: ${name}`, () => quick(name, () => prompt(text)));
for (const [name, text] of Object.entries({ 'leading spaces': `${gap}x`, 'a gap in a value': `name = a${gap}b`, 'a gap in a key': `API_KEY=a${gap}b`, 'a gap in a label': `My${gap}key: x`, 'only a name': `name${gap}x`, tabs: `a${'\t'.repeat(10_000)}b`,
  'a key that never stops wrapping': `API_KEY=abcd1234\n${'abcd1234\n'.repeat(5_000)}` })) {
  test(`cloud variables: ${name}`, () => quick(name, () => groupCloudVars(text)));
  test(`importing: ${name}`, () => quick(name, () => extractFromText(text, 'a.txt')));
}
test('importing: a gap in JSON', () => quick('JSON', () => extractFromText(JSON.stringify({ api_key: `a${gap}b` }), 'a.json')));
test('one pasted key with a run of commas', () => quick('commas', () => normalizeSecret(`a${','.repeat(100_000)}b`)));
test('one pasted key with a run of quotes', () => quick('quotes', () => normalizeSecret(`a${'"'.repeat(100_000)}b`)));
test('one pasted key with a gap', () => quick('one key', () => normalizeSecret(`a${gap}b`)));

test('a private key is still found and replaced, whatever its type', () => {
  for (const type of ['', 'RSA ', 'EC ', 'OPENSSH ', 'ENCRYPTED ']) {
    const pem = `-----BEGIN ${type}PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\n${'MIIEvQIBADANBg+/\n'.repeat(20)}-----END ${type}PRIVATE KEY-----`;
    for (const text of [pem, `see ${pem} and ${pem}`, `-----BEGIN PRIVATE KEY----- ${pem}`, pem.replaceAll('\n', '\\n')]) {
      const r = prompt(text), out = r.body.messages[0].content;
      assert.ok(r.counts.secrets >= 1, type || 'plain'); assert.doesNotMatch(out, /MIIEvQ/, type || 'plain');
    }
  }
});
test('a private key with dashes in the middle is still replaced', () => {
  const r = prompt(`-----BEGIN PRIVATE KEY-----\n${'MIIEvQIBADANBg+/\n'.repeat(3)}----- note -----\n${'MIIEvQIBADANBg+/\n'.repeat(3)}-----END PRIVATE KEY----- and -----BEGIN PRIVATE KEY----- alone`);
  assert.doesNotMatch(r.body.messages[0].content, /MIIEvQ/); assert.match(r.body.messages[0].content, / and -----BEGIN PRIVATE KEY----- alone$/);
});
test('cloud values are read as before', () => {
  const value = line => groupCloudVars(`AWS_ACCESS_KEY_ID=AKIAFAKEFAKEFAKEFAKE\n${line}`)[0]?.fields.secretAccessKey;
  const s = 'fake/secret+value0000000000000000000000';
  for (const line of [`AWS_SECRET_ACCESS_KEY=${s}`, `  export AWS_SECRET_ACCESS_KEY = "${s}" ; `, `# AWS_SECRET_ACCESS_KEY: '${s}',`, `"AWS_SECRET_ACCESS_KEY": "${s}",`, `$env:AWS_SECRET_ACCESS_KEY="${s}"`]) assert.equal(value(line), s, line);
  assert.equal(value('AWS_SECRET_ACCESS_KEY="two   three    spaces"'), 'two   three    spaces', 'spaces inside a value are kept');
});
