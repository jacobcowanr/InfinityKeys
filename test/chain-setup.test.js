// "Set it up for me": the proposed fallback order, the in-app key test's ranking, sales, and saving. Fake keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';
import { suggestChain, testWinners, smartRoutes, chainChanges } from '../src/renderer/chain-setup.js';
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
test('a lasting test failure drops a chain key; one that may clear on its own, or a gateway problem, does not', () => {
  const use = (mode, t) => suggestChain(groups(), mode, { ...tests, 'openai-broke': t }).find(k => k.id === 'openai-broke').use;
  for (const mode of ['keep', 'fast', 'best']) {
    for (const code of ['no_credits', 'key_rejected', 'model_unavailable']) assert.equal(use(mode, { code }), false, code);
    for (const code of ['timeout', 'rate_limited', 'error', 'stopped', 'cap', 'server_stopped', 'no_model']) assert.equal(use(mode, { code }), true, code);
  }
});
test('untested broken keys are not suggested, but one already in the chain is never dropped for you', () => {
  for (const mode of ['fast', 'best', 'free', 'cheap', 'sale', 'uncensored', 'keep']) {
    const use = Object.fromEntries(suggestChain(groups(), mode, tests).map(k => [k.id, k.use]));
    assert.equal(use['groq-dead'], false); assert.equal(use['groq-2'], false); assert.equal(use['openai-broke'], true); assert.equal(use['or-new'], true);
  }
  assert.deepEqual(suggestChain([], 'free'), []);
});
test('guided free-only excludes allowances, conflicting costs and unknown prices, including existing routes', () => {
  const g = groups();
  const open = g[2].keys;
  open[0].zeroPrice = true;
  assert.deepEqual(ids(suggestChain(g, 'freeOnly')), ['or-1']);
  assert.deepEqual(suggestChain(g, 'freeOnly', tests), []);
  open[0].model = '';
  assert.deepEqual(suggestChain(g, 'freeOnly'), []);
});

test('easiest prefers working models and excludes stopped servers even with earlier measurements', () => {
  const g = groups();
  g[1].keys[0].offline = true;
  const picked = t => ids(suggestChain(g, 'easy', t).filter(k => k.use));
  assert.deepEqual(picked({}), ['groq-1', 'or-1', 'groq-2']);
  assert.deepEqual(picked(tests), ['groq-1', 'or-new', 'or-1'], 'balanced weighs speed, not the quiz score');
});

test('smart routing gets passed keys only, and ik:free only free ones', () => {
  const r = smartRoutes(groups(), tests, id => id !== 'or-new');
  assert.deepEqual(Object.keys(r), ['ik:fast', 'ik:best', 'ik:cheap', 'ik:free']);
  assert.deepEqual(r['ik:best'][0], { provider: 'openai', model: 'openai-1-model' });
  assert.deepEqual(r['ik:free'].map(e => e.provider), ['openrouter', 'groq']);
});

const price = (i, o, source = 'override') => ({ in: i, out: o, source });
const MODES = ['keep', 'easy', 'freeOnly', 'fast', 'best', 'free', 'cheap', 'sale', 'uncensored'];
const one = (provider, providerName, k) => ({ provider, providerName, keys: [k] });
const timed = (ms, n, extra = {}) => ({ attempts: n, ok: n, reliability: 1, stale: false, ttft: { n, p50: ms, p95: null }, total: { n, p50: ms * 3, p95: null }, ...extra });

test('cheapest puts a zero price ahead of an expensive key before any test', () => {
  const g = [one('anthropic', 'Anthropic', { ...key('claude', false), price: price(15, 75, 'list') }),
    one('zed', 'Zed', { ...key('nothing', true), price: price(0, 0), zeroPrice: true })];
  const rows = suggestChain(g, 'cheap');
  assert.deepEqual(ids(rows), ['nothing', 'claude']);
  assert.match(rows[0].why, /override is zero/);
  assert.match(suggestChain(g, 'freeOnly')[0].why, /charges may still apply/);
  g[1].keys[0].price.source = 'free model';
  assert.equal(suggestChain(g, 'cheap')[0].why, 'Listed as free.');
  assert.deepEqual([rows[1].why, rows[1].whyValues], ['Costs ${in} in and ${out} out per million tokens.', { in: 15, out: 75 }]);
  g.push(one('allow', 'Allow', { ...key('allowance', true), price: price(0, 0, 'free tier') }), one('aaa', 'Aaa', key('mystery', false)));
  assert.deepEqual(ids(suggestChain(g, 'cheap')), ['nothing', 'allowance', 'claude', 'mystery'], 'unknown is never cheapest');
  assert.deepEqual(ids(suggestChain(g, 'easy')), ['nothing', 'allowance', 'claude', 'mystery'], 'ties go by known price, not by name');
  assert.deepEqual(ids(suggestChain(g, 'freeOnly')), ['nothing']);
  assert.equal(suggestChain(g, 'cheap', { claude: { ms: 1, score: 8, cost: 0.01 } })[0].id, 'nothing', 'a test does not jump a dearer key ahead');
});

const fourKeys = () => [one('a', 'A', key('limited', true, 'rate_limited', 1)), one('b', 'B', key('down', true, 'provider_down', 2)),
  one('c', 'C', key('fine', true, 'valid', 3)), one('d', 'D', key('unseen', true, 'unchecked', 4))];
test('the default proposal keeps keys that may recover, behind the working one', () => {
  for (const mode of MODES.filter(m => m !== 'freeOnly' && m !== 'keep')) {
    const rows = suggestChain(fourKeys(), mode);
    assert.equal(rows[0].id, 'fine', mode); assert.ok(rows.every(k => k.use), mode);
  }
  const rows = suggestChain(fourKeys(), 'easy');
  assert.deepEqual(ids(rows), ['fine', 'unseen', 'limited', 'down']);
  assert.equal(rows.find(k => k.id === 'limited').why, 'Rate limited right now. This may clear on its own.');
});
test('chain changes name every key that would leave, what joins, and a real reorder', () => {
  const g = fourKeys();
  const rows = suggestChain(g, 'easy');
  let c = chainChanges(g, rows);
  assert.deepEqual([ids(c.added), ids(c.removed), ids(c.kept), c.reordered], [[], [], ['fine', 'unseen', 'limited', 'down'], true]);
  c = chainChanges(g, suggestChain(g, 'keep'));
  assert.deepEqual([ids(c.kept), c.reordered], [['limited', 'down', 'fine', 'unseen'], false]);
  rows.find(k => k.id === 'down').use = false;
  c = chainChanges(g, rows);
  assert.deepEqual(c.removed.map(k => [k.id, k.reason]), [['down', 'It is unticked in this proposal.']]);
  c = chainChanges(g, suggestChain(g, 'freeOnly'));
  assert.deepEqual(c.removed.map(k => k.reason), Array(4).fill('It has no verified free price.'), 'filtered before ranking, still listed');
  g[0].keys[0].state = 'invalid'; g.push(one('e', 'E', key('new', true)));
  c = chainChanges(g, suggestChain(g, 'easy'));
  assert.deepEqual([ids(c.added), c.removed.map(k => [k.id, k.reason, k.reasonValues])], [['new'], [['limited', 'The provider rejected this key.', {}]]]);
  assert.deepEqual(chainChanges([], []), { added: [], removed: [], kept: [], reordered: false });
  assert.equal(chainChanges(fourKeys(), suggestChain(fourKeys(), 'keep').filter(k => k.id !== 'limited')).reordered, false, 'leaving is not reordering');
});

test('fastest trusts several recent timings over one lucky one, and failures and age count against a key', () => {
  const g = (a, b) => [one('a', 'A', { ...key('a', true), perf: { passive: a, benchmark: null } }), one('b', 'B', { ...key('b', true), perf: { passive: b, benchmark: null } })];
  const top = (a, b, mode = 'fast') => suggestChain(g(a, b), mode)[0];
  assert.equal(top(timed(100, 1), timed(400, 40)).id, 'b');
  assert.deepEqual([top(timed(100, 9), timed(400, 40)).why, top(timed(100, 9), timed(400, 40)).whyValues], ['Answers start in about {ms} ms over {n} requests.', { ms: 100, n: 9 }]);
  assert.equal(top(timed(100, 20, { stale: true }), timed(400, 6)).id, 'b');
  const flaky = timed(100, 10, { attempts: 20, reliability: 0.5 });
  for (const mode of ['fast', 'easy']) assert.equal(top(flaky, timed(900, 10), mode).id, 'b', mode);
  assert.deepEqual(suggestChain(g(flaky, timed(900, 10)), 'fast')[1].whyValues, { percent: 50, n: 20 });
  assert.deepEqual(suggestChain(g(timed(500, 8), null), 'easy')[0].whyValues, { percent: 100, n: 8, ms: 500 });
  assert.equal(suggestChain(g(null, timed(400, 40)), 'fast', { a: { ms: 100, score: 8 } })[0].id, 'b', 'one test does not outrank forty real answers');
  assert.equal(top(null, timed(900, 1), 'best').why, 'Quality not tested yet.');
});
test('unlike timings are not compared, and nothing passed in is changed', () => {
  const g = [one('a', 'A', { ...key('a', true), perf: { passive: null, benchmark: timed(50, 9) } }), one('b', 'B', key('b', true)), one('c', 'C', key('c', true))];
  const t = { b: { ms: 900, score: 8 }, c: { ms: 800, score: 8 } };
  const before = JSON.stringify([g, t]);
  const rows = suggestChain(g, 'fast', t);
  assert.deepEqual(ids(rows), ['c', 'b', 'a']);
  assert.equal(rows[2].why, 'Its timings are a different kind, so they are not compared.');
  for (const mode of MODES) for (const k of suggestChain(g, mode, t)) assert.ok(k.why && !k.why.includes('<') && typeof k.whyValues === 'object', mode);
  chainChanges(g, rows);
  assert.equal(JSON.stringify([g, t]), before);
});
test('Balanced does not add a key with no model; the other orders do, and one in the chain always stays', () => {
  const g = [one('a', 'A', { ...key('mine', true, 'valid', 1), model: '' }), one('b', 'B', { ...key('other', true), model: '' })];
  for (const mode of ['easy', 'fast', 'best', 'cheap', 'keep']) assert.deepEqual(suggestChain(g, mode).map(k => [k.id, k.use]), [['mine', true], ['other', mode !== 'easy']], mode);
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
