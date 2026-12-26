// "Set it up for me": the proposed fallback order, the in-app key test's ranking, sales, and saving. Fake keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import { suggestChain, testWinners, smartRoutes } from '../src/renderer/chain-setup.js';
import { gradeQuiz, QUIZ_TOTAL, QUIZ_PROMPT } from '../src/core/key-quiz.js';
import { livePrice } from '../src/core/sale.js';

const key = (id, free, state = 'valid', chainPosition = null) => ({ id, name: id, model: `${id}-model`, free, state, inChain: !!chainPosition, chainPosition });
const groups = () => [
  { provider: 'groq', providerName: 'Groq', keys: [key('groq-1', true), key('groq-2', true), key('groq-dead', true, 'invalid')] },
  { provider: 'openai', providerName: 'OpenAI', keys: [key('openai-1', false), key('openai-broke', false, 'no_credits', 1)] },
  { provider: 'openrouter', providerName: 'OpenRouter', keys: [key('or-1', true), key('or-new', true, 'unchecked')] },
];
const tests = {
  'groq-1': { ms: 300, score: 5, cost: 0 }, 'groq-2': { code: 'timeout', message: 'No reply in time.' },
  'openai-1': { ms: 900, score: 8, cost: 0.002 }, 'or-1': { ms: 1500, score: 7, cost: 0.0005, sale: { percent: 60 } }, 'or-new': { ms: 700, score: 7, cost: null },
};
const ids = rows => rows.map(k => k.id);

test('untested: free first, working keys, one per provider before any second, and broken keys last', () => {
  assert.deepEqual(ids(suggestChain(groups(), 'free')), ['groq-1', 'or-1', 'groq-2', 'or-new', 'openai-1', 'groq-dead', 'openai-broke']);
});
test('keep leaves today\'s order alone and adds the rest after it', () => {
  assert.equal(ids(suggestChain(groups(), 'keep', tests))[0], 'openai-broke');
});
test('each category is ordered by what the test measured', () => {
  const top = (mode, n = 4) => ids(suggestChain(groups(), mode, tests, new Set(['or-new']))).slice(0, n);
  assert.deepEqual(top('fast'), ['groq-1', 'or-new', 'openai-1', 'or-1']);
  assert.deepEqual(top('best'), ['openai-1', 'or-new', 'or-1', 'groq-1']);
  assert.deepEqual(top('free'), ['or-new', 'or-1', 'groq-1', 'openai-1']);
  assert.deepEqual(top('cheap'), ['groq-1', 'or-1', 'openai-1', 'or-new'], 'an unknown price is never called cheap');
  assert.deepEqual(top('sale'), ['or-1', 'groq-1', 'openai-1', 'or-new']);
  assert.deepEqual(top('uncensored', 2), ['or-new', 'openai-1']);
  assert.deepEqual(testWinners(groups(), tests, new Set(['or-new'])), { fast: 'groq-1', best: 'openai-1', free: 'or-new', cheap: 'groq-1', sale: 'or-1', uncensored: 'or-new' });
  assert.deepEqual(testWinners(groups(), {}), {}, 'no test, no winners');
});
test('a key that got no answer in time is left out, even one in the chain; a gateway problem drops nothing', () => {
  const use = (mode, t) => suggestChain(groups(), mode, { ...tests, 'openai-broke': t }).find(k => k.id === 'openai-broke').use;
  for (const mode of ['keep', 'fast', 'best']) {
    for (const code of ['timeout', 'no_credits', 'key_rejected']) assert.equal(use(mode, { code }), false, code);
    for (const code of ['stopped', 'cap', 'server_stopped', 'no_model']) assert.equal(use(mode, { code }), true, code);
  }
});
test('untested broken keys are not suggested, but one already in the chain is never dropped for you', () => {
  for (const mode of ['fast', 'best', 'free', 'cheap', 'sale', 'uncensored', 'keep']) {
    const use = Object.fromEntries(suggestChain(groups(), mode, tests).map(k => [k.id, k.use]));
    assert.equal(use['groq-dead'], false); assert.equal(use['groq-2'], false); assert.equal(use['openai-broke'], true); assert.equal(use['or-new'], true);
  }
  assert.deepEqual(suggestChain([], 'free'), []);
});
test('smart routing gets passed keys only, and ik:free only free ones', () => {
  const r = smartRoutes(groups(), tests, id => id !== 'or-new');
  assert.deepEqual(Object.keys(r), ['ik:fast', 'ik:best', 'ik:cheap', 'ik:free']);
  assert.deepEqual(r['ik:best'][0], { provider: 'openai', model: 'openai-1-model' });
  assert.deepEqual(r['ik:free'].map(e => e.provider), ['openrouter', 'groq']);
});

const right = ['391', '3', 'tenalp', '42', '7', 'no', 'Wednesday', '3.2'];
test('the quiz is graded on this computer: right, wrong, dressed-up and unusable replies', () => {
  const reply = a => a.map((x, i) => `${i + 1}: ${x}`).join('\n');
  assert.equal(right.length, QUIZ_TOTAL);
  assert.equal(gradeQuiz(reply(right)), QUIZ_TOTAL);
  assert.equal(gradeQuiz(`<think>1: 5</think>\n${right.map((x, i) => `**${i + 1}.** "${x}".`).join('\n')}`), QUIZ_TOTAL);
  assert.equal(gradeQuiz(reply(['390', ...right.slice(1)])), QUIZ_TOTAL - 1);
  assert.equal(gradeQuiz('Sure, happy to help!'), null); assert.equal(gradeQuiz(''), null);
  assert.ok(!/391|tenalp|wednesday/i.test(QUIZ_PROMPT), 'the prompt never gives an answer away');
});

test('a sale is a live price at least 50% off, timed or under list price', () => {
  const p = (i, o, overrides) => ({ prompt: String(i / 1e6), completion: String(o / 1e6), overrides });
  const timed = p(1, 4, [{ utc_start: 1500, utc_end: 100, ...p(0.5, 2) }, { utc_start: 100, utc_end: 1500, ...p(1, 4) }]);
  const at = t => livePrice(timed, null, new Date(`2026-12-26T${t}:00Z`));
  assert.deepEqual(at('23:30').sale, { percent: 50, until: '2026-12-27T01:00:00.000Z' }); assert.equal(at('23:30').price.input, 0.5);
  assert.equal(at('00:30').sale.until, '2026-12-26T01:00:00.000Z', 'a window that crosses midnight');
  assert.equal(at('01:00').sale, null); assert.equal(at('01:00').price.input, 1);
  assert.deepEqual(livePrice(p(1, 3), { in: 2, out: 8 }).sale, { percent: 60, until: null });
  assert.equal(livePrice(p(1, 5), { in: 2, out: 8 }).sale, null, '40% off is not a sale');
  assert.equal(livePrice(p(0, 0), { in: 2, out: 8 }).sale, null, 'free is not a sale');
  assert.equal(livePrice({}, null), null);
});

test('a test prompt may go to an unchecked uncensored model on your own running server, and never to a stopped one', async () => {
  const { canTestPrompt } = await import('../src/core/server-link.js');
  const own = { name: 'My Heretic', provider: 'custom', baseUrl: 'http://127.0.0.1:9/v1', status: { state: 'unchecked' } };
  assert.equal(canTestPrompt(own), true);
  assert.equal(canTestPrompt({ ...own, server: { state: 'stopped' } }), false);
  assert.equal(canTestPrompt({ ...own, name: 'Plain' }), false, 'any other unchecked key needs its check first');
  assert.equal(canTestPrompt({ ...own, status: { state: 'invalid' } }), false);
  assert.equal(canTestPrompt({ status: { state: 'valid' } }), true); assert.equal(canTestPrompt(null), false);
});

test('saving an order keeps chosen models, touches only that universal key, and rejects unknown keys', async () => {
  tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const v = new Vault().init(); v.ensureUniversals();
  const a = v.addKey({ name: 'A', provider: 'groq', secret: 'gsk_fakefakefakefakefake0001' }).id;
  const b = v.addKey({ name: 'B', provider: 'openrouter', secret: 'sk-or-v1-fakefakefakefakefake0002' }).id;
  v.addToChain([a]); v.setChainModel(a, 'my-model'); v.addToChain([a], '', 2);
  assert.equal(v.setChainOrder([b, a]), 2);
  assert.deepEqual(v.read().chain, [{ keyId: b, model: '' }, { keyId: a, model: 'my-model' }]);
  assert.deepEqual(v.getChain(undefined, 2).map(c => c.keyId), [a]);
  assert.throws(() => v.setChainOrder(['nope']), /Unknown key/);
  assert.equal(v.read().chain.length, 2, 'a refused save changes nothing');
  v.setChainModel(b, 'vendor/paid-model');
  const or = v.chainOptions().find(g => g.provider === 'openrouter').keys[0];
  assert.equal(or.model, 'vendor/paid-model'); assert.equal(or.free, false, 'a paid OpenRouter model is not free');
});
