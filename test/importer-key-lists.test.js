// Lists of keys as people paste them: every key comes back, and nothing is glued together.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

tempHome();
const { Vault } = await import('../src/core/vault.js');
const { scanUploads } = await import('../src/core/importer.js');
const vault = new Vault().init();
const mistral = ['Ab3dEf7h', 'Jk2Lm5No', 'Pq6Rs8Tu', 'Vw9Xy4Z0'].join(''), google = `AIza${'Sy3kLm9'.repeat(5)}`, github = `ghp_${'a1B2c3'.repeat(6)}`;
const or1 = `sk-or-v1-${'a1b2c3d4'.repeat(8)}`, or2 = `sk-or-v1-${'e5f6a7b8'.repeat(8)}`, groq = `gsk_${'Ab3dEf7h'.repeat(6)}wxyz`;
const openai = `sk-proj-${'Zz9yXx8w'.repeat(6)}`, claude = `sk-ant-api03-${'Qq1wEe2r'.repeat(10)}`, hex = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
const found = async (text, name) => (await scanUploads([name ? { name, bytes: Buffer.from(text) } : { name: 'Pasted keys', text }], vault)).filter(c => !c.skipped).map(c => c.value);

const PASTES = {
  'three keys, one per line': [`${or1}\n${or2}\n${groq}\n`, [or1, or2, groq]],
  'two keys, Windows line ends': [`${groq}\r\n${openai}\r\n`, [groq, openai]],
  'blank lines between': [`${or1}\n\n${or2}\n`, [or1, or2]],
  'a key, then a model name': [`OpenAI: ${openai}\ngpt-4o\n`, [openai]],
  '.env, then a model name': [`GROQ_API_KEY=${groq}\nclaude-3-opus\n`, [groq]],
  '.env': [`GROQ_API_KEY=${groq}\nOPENAI_API_KEY=${openai}\n`, [groq, openai]],
  'spreadsheet without a header': [`GROQ_API_KEY\t${groq}\nOPENAI_API_KEY\t${openai}\nANTHROPIC_API_KEY\t${claude}\n`, [groq, openai, claude]],
  'spreadsheet without a header, keys without a known start': [`MISTRAL_API_KEY\t${mistral}\nCOHERE_API_KEY\t${mistral.toLowerCase()}\n`, [mistral, mistral.toLowerCase()]],
  'spreadsheet with plain names': [`Groq\t${groq}\nOpenAI\t${openai}\n`, [groq, openai]],
  'spreadsheet with a header': [`Name\tAPI Key\nGroq\t${groq}\nOpenAI\t${openai}\n`, [groq, openai]],
  'one name and key': [`API key\t${claude}\n`, [claude]],
  'CSV without a header': [`GROQ_API_KEY,${groq}\nOPENAI_API_KEY,${openai}\n`, [groq, openai], 'keys.csv'],
  'a key wrapped over two lines': [`OPENAI_API_KEY=${openai.slice(0, 40)}\n${openai.slice(40)}\n`, [openai]],
  'a bare key wrapped over three lines': [`${claude.slice(0, 40)}\n${claude.slice(40, 80)}\n${claude.slice(80)}\n`, [claude]],
  'an OpenRouter key wrapped over two lines': [`${or1.slice(0, 50)}\n${or1.slice(50)}\n`, [or1]]
};
for (const [name, [text, want, file]] of Object.entries(PASTES)) test(name, async () => assert.deepEqual((await found(text, file)).sort(), [...want].sort()));

test('a whole key is not mixed up with a line under it that only looks like the rest of it', async () => {
  for (const key of [google, github]) assert.ok((await found(`${key}\n${hex}\n`)).includes(key), key.slice(0, 9));
});
