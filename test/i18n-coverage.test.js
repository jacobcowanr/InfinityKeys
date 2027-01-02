// Text the desktop app passes to tr() must have a Spanish entry, so a new screen can't ship half translated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hasSpanish, translate, TRANSLATIONS } from '../src/renderer/i18n.js';
import { WORKFLOW_TOOLS, workflowSnippet } from '../src/core/workflow-connections.js';
import { PLATFORM_RESEARCH } from '../src/core/platform-research.js';
import { KINDS, MEMBER_STATES, REFUSALS } from '../src/renderer/member-cards.js';

// Windows checks files out with CRLF, and the table check below looks for `;` at the end of a line.
const read = f => fs.readFileSync(new URL(`../src/renderer/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const plain = s => s.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');

test('every tr() text in the app has Spanish', () => {
  const missing = new Set();
  for (const file of ['app.js', 'response-performance.js', 'member-cards.js', 'workspace.js', 'update-row.js', 'server-row.js', 'remote-connections.js'])
    for (const m of read(file).matchAll(/\btr[fb]?\((?:[^()'"`]*\?\s*)?(['"])((?:\\.|(?!\1).)*)\1(?:\s*:\s*(['"])((?:\\.|(?!\3).)*)\3)?/g))
      for (const text of [m[2], m[4]]) if (/[a-z]{2}/i.test(text || '') && !hasSpanish(plain(text))) missing.add(plain(text));
  assert.deepEqual([...missing], []);
});

test('ranking reasons and workflow notes have Spanish', () => {
  const missing = [];
  for (const m of read('chain-setup.js').matchAll(/['"]([A-Z{$][^'"\n]*\.)['"]/g)) if (!hasSpanish(m[1])) missing.push(m[1]);
  for (const t of WORKFLOW_TOOLS) for (const text of [t.where, t.needs, workflowSnippet(t.id, { baseUrl: 'http://127.0.0.1:1', key: 'k' }).note]) if (!hasSpanish(text)) missing.push(text);
  for (const text of [...PLATFORM_RESEARCH.map(p => p.note), ...Object.values(MEMBER_STATES), ...Object.values(REFUSALS), ...Object.values(KINDS)]) if (!hasSpanish(text)) missing.push(text);
  for (const m of read('member-cards.js').matchAll(/(?:row|button)\((?:'\w+', )?'([A-Z][^']+)'/g)) if (!hasSpanish(m[1])) missing.push(m[1]);
  for (const text of ['Free models only', 'Free and cheap models', 'Any model, best first', 'a day', 'a month', 'in total', 'No price limit', 'Monthly', 'Daily', 'Total', 'Agent frameworks', 'Workflow tools', 'Coding agents', 'Copy setup']) if (!hasSpanish(text)) missing.push(text);
  assert.deepEqual(missing, []);
});

test('Agent Workspace tables, dialogs and messages have Spanish', async () => {
  const w = await import('../src/renderer/workspace.js'), src = read('workspace.js'), main = f => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8'), missing = new Set();
  const need = [...[...w.GOALS, w.LOCAL].flatMap(g => g.slice(1)), w.LOCAL_USE, ...w.PERMISSIONS.flatMap(p => p.slice(1, 3)), ...[w.CHOICES, w.NOTES, w.ASKS, w.ENGINE_STATES, w.ENGINE_CODES].flatMap(o => Object.values(o)),
    ...[...src.matchAll(/(?:title|confirmLabel|okLabel|placeholder): '([^']+)'/g), ...src.matchAll(/toast\('([^']+)'\)/g)].map(m => m[1])];
  // What the main process says to the owner. toast() and the error box translate it.
  for (const f of ['main/agent-workspace.js', 'agent-workspace/attachments.js']) for (const m of main(f).matchAll(/(?:new Error\(|message: )'((?:\\.|[^'\\])+)'/g)) need.push(plain(m[1]));
  for (const text of need) if (!hasSpanish(text)) missing.add(text);
  assert.deepEqual([...missing], []);
});

test('everything ChatGPT sign-in can say has Spanish and French', () => {
  const missing = [];
  for (const f of ['core/chatgpt-oauth.js', 'core/chatgpt-accounts.js', 'agent-workspace/chatgpt-errors.js', 'agent-workspace/adapters/chatgpt-plan.js', 'main/chatgpt-signin.js', 'main/agent-workspace.js']) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8').split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
    // Sentences only. What is sent to a model, and header values, aren't shown.
    for (const m of src.matchAll(/'((?:\\.|[^'\\\n])+[.!?])'/g)) { const text = plain(m[1]); if (/^[A-Z].* .* /.test(text) && !/^(You are the assistant|Tools InfinityKeys runs)/.test(text)) missing.push(...both(text).map(t => `${f} ${t}`)); }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('priority cards, order notes and connection results, which reach tr() through a table, have Spanish', () => {
  const app = read('app.js'), missing = [];
  for (const name of ['UK_GOALS', 'PRIORITIES', 'CHAIN_MODES', 'CHAIN_MODE_NOTES', 'CHAIN_WINS', 'WORKFLOW_STATES', 'WORKFLOW_RESULTS', 'connectionResults', 'STATE_LABEL']) {
    const at = app.indexOf(`const ${name} = `); assert.ok(at > 0, name);
    for (const m of app.slice(at, app.indexOf(';\n', at)).matchAll(/(['"])([A-Z](?:\\.|(?!\1).)*)\1/g)) if (/ |^[A-Z][a-z]+/.test(m[2]) && !/^M\d/.test(m[2]) && !hasSpanish(plain(m[2]))) missing.push(m[2]);
  }
  assert.deepEqual([...new Set(missing)], []);
});

// Text that reaches the window from data files and from the main process. A name or number in the middle is filled in,
// so the check is that the whole sentence changes in both languages.
const parts = text => text.split(/(?<=[.!?]) /).filter(s => /[a-z]{2,} [a-z]{2,} [a-z]{2,}/i.test(s));
const both = text => ['es', 'fr-CA'].filter(l => !Object.hasOwn(TRANSLATIONS[l], text) && (translate(l, text) === text || parts(text).some(s => translate(l, text).includes(s)))).map(l => `${l}: ${text}`);

test('provider, storage, agent and token notes have Spanish and French', async () => {
  const json = f => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8'));
  const { AGENTS, agentSnippet } = await import('../src/core/agents.js');
  const app = read('app.js'), src = f => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const texts = [...json('providers.json').providers.map(p => p.freeTier), ...json('storage.json').storage.map(s => s.free),
    ...AGENTS.flatMap(a => [/ /.test(a.where) && a.where, agentSnippet(a.id, { baseUrl: 'http://127.0.0.1:1', key: 'k' }).note]),
    ...[...src('core/oauth.js').matchAll(/(?:note|urlLabel): '((?:\\.|[^'\\])+)'/g), ...src('agent/monitor.js').matchAll(/(?:plan|hint): '((?:\\.|[^'\\])+)'/g),
      ...app.slice(app.indexOf('const freeAlternativeDetails'), app.indexOf('const provCard')).matchAll(/note: '((?:\\.|[^'\\])+)'/g)].map(m => plain(m[1])),
    ...[...app.slice(app.indexOf('const MCP_CLIENTS'), app.indexOf('function setupModal')).matchAll(/where: '((?:\\.|[^'\\])+)'/g)].map(m => plain(m[1])).filter(t => / /.test(t))].filter(Boolean);
  assert.ok(texts.length > 150, String(texts.length));
  assert.deepEqual(texts.flatMap(both), []);
});

test('errors and status messages from the main process have Spanish and French', () => {
  // Never shown in the window: checks on a request the window itself builds, and key storage internals.
  const INTERNAL = /^(Bad path|Unknown (alias|field|part|snippet|tier|agent|guardrail mode|secret access mode|restore mode|export format|key id)|Only the InfinityKeys desktop window|kind must be|tier must be|providers and models must be|budgetPeriod must|secret is required|label is required|size mismatch|Data key|Invalid profile id|Invalid INFINITYKEYS|Status must be|Unknown universal)/;
  const files = ['main/main.js', 'main/update-check.js', 'main/workflow-keys.js', 'agent/monitor.js',
    ...['alerts', 'backup', 'checker', 'cloud', 'combos', 'discover', 'exporter', 'health', 'hooks', 'hosts/request', 'hosts/runpod', 'hosts/thunder', 'importer', 'models', 'oauth', 'profiles', 'providers', 'routing', 'server-control', 'server-link', 'speed-test', 'test-prompt-result', 'vault', 'wipe'].map(f => `core/${f}.js`)];
  const missing = [];
  for (const f of files) {
    const src = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    for (const m of src.matchAll(/(?:new Error\(|issues\.push\(|warnings\.push\(|fixes\.push\(|\b(?:message|reason|hint):\s*)(?:'((?:\\.|[^'\\])+)'|`((?:\\.|[^`\\])+)`)/g)) {
      const text = plain(m[1] ?? m[2].replace(/\$\{sentence\([^}]*\}/g, 'X1.').replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, 'X1').replace(/\$\{.*$/, ''));
      if (/[a-z]{2,} [a-z]{2,}/i.test(text) && !text.startsWith('X1 and did not stop') && !INTERNAL.test(text) && !/^\s*X1\s*$/.test(text)) missing.push(...both(text).map(t => `${f} ${t}`));
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

test('a message with a name in it is translated around the name, and the name is left alone', () => {
  assert.equal(translate('fr-CA', '"Paste $& keys" is a token, not an API key, so it can\'t be in the chain. Move it to Tokens.'),
    '« Paste $& keys » est un jeton et non une clé API. Il ne peut donc pas faire partie de la chaîne. Déplacez-le vers Jetons.'.replace('« ', '«\u00a0').replace(' »', '\u00a0»'));
  assert.equal(translate('es', '3 key(s) not checked in 24h: Groq main, Mistral'), 'Claves sin verificar en las últimas 24\u00a0h (3): Groq main, Mistral');
  // A server message is the reason followed by what it means for the bill; both parts change.
  assert.equal(translate('fr-CA', 'The pod was not ready within 20 minutes. The pod may be billing.'), 'Le pod n’était pas prêt après 20 minutes. Le pod est peut-être facturé.');
  assert.equal(translate('fr-CA', 'The new pod costs $0.89 an hour instead of $0.40 an hour and did not stop. RunPod has not confirmed the stop. It may be billing.'),
    'Le nouveau pod coûte 0,89\u00a0$ l’heure au lieu de 0,40\u00a0$ l’heure et ne s’est pas arrêté. RunPod n’a pas confirmé l’arrêt. La facturation continue peut-être.');
  assert.equal(translate('es', 'A provider said something new'), 'A provider said something new');
  assert.equal(translate('en', '3 key(s) not checked in 24h: Groq'), '3 key(s) not checked in 24h: Groq');
});

test('every text has both languages, with the same placeholders', () => {
  const { es, 'fr-CA': fr } = TRANSLATIONS, slots = s => [...s.matchAll(/\{\+?\w+\}/g)].map(m => m[0]).sort().join();
  assert.deepEqual(Object.keys(fr).filter(k => k !== ': ' && !Object.hasOwn(es, k)), []);
  assert.deepEqual(Object.keys(es).filter(k => !Object.hasOwn(fr, k)), []);
  assert.deepEqual(Object.keys(es).filter(k => slots(k) !== slots(es[k]) || slots(k) !== slots(fr[k])), []);
});
