// Dev only: build a throwaway demo profile with FAKE keys for screenshots (never the real vault).
// Usage: INFINITYKEYS_HOME=/tmp/ik-demo INFINITYKEYS_KEYSTORE=file node scripts/seed-demo.js
import { Vault } from '../src/core/vault.js';

const home = process.env.INFINITYKEYS_HOME || '';
if (!home || /\.infinitykeys\/?$/.test(home) || process.env.INFINITYKEYS_KEYSTORE !== 'file') {
  console.error('Refusing: set INFINITYKEYS_HOME to a temp folder and INFINITYKEYS_KEYSTORE=file.');
  process.exit(1);
}
const fake = (prefix, n = 40) => prefix + 'DEMO' + 'x'.repeat(Math.max(0, n - prefix.length - 8)) + 'FAKE';
const now = Date.now();
const at = (min) => new Date(now - min * 60_000).toISOString();
const demo = [
  ['Groq main', 'groq', fake('gsk_'), ['llm'], 'used for the universal key', 'valid', 'OK · 14 models', 2, 212],
  ['OpenRouter', 'openrouter', fake('sk-or-v1-', 70), ['llm'], 'free models backup', 'valid', 'OK · credits left', 2, 388],
  ['Google AI Studio', 'google', fake('AIza', 39), [], 'Gemini for Hermes', 'valid', 'OK', 5, 301],
  ['Cerebras', 'cerebras', fake('csk-', 52), ['llm'], '', 'rate_limited', '429 · resets in 40s', 9, 120],
  ['OpenAI (old)', 'openai', fake('sk-proj-', 60), ['old'], 'rotate me', 'no_credits', '402 · insufficient_quota', 30, 0],
  ['GitHub token (n8n)', 'github', fake('ghp_', 40), ['ci'], 'used for n8n', 'valid', 'OK', 60, 180],
  ['GitHub token (Claude)', 'github', fake('github_pat_', 82), ['dev'], 'used for Claude', 'invalid', '401 · Bad credentials', 60, 95],
  ['Mistral', 'mistral', fake('', 32), [], '', 'unchecked', '', 0, 0]
];
const v = new Vault().init();
v.mutate(d => {
  d.keys = []; d.chain = [];
  Object.assign(d.settings, { gatewayPort: Number(process.env.IK_DEMO_PORT || 18790), checkIntervalMin: 0, monitorIntervalMin: 0, autoUpdate: false });
});
for (const [name, provider, secret, tags, notes, state, message, ago, latencyMs] of demo) {
  const k = v.addKey({ name, provider, secret, tags, notes });
  v.mutate(d => {
    const x = d.keys.find(y => y.id === k.id);
    x.status = { state, message, checkedAt: state === 'unchecked' ? null : at(ago), latencyMs: latencyMs || undefined };
    if (['Groq main', 'OpenRouter', 'Cerebras'].includes(name)) d.chain.push({ keyId: k.id, model: '' });
  });
}
console.log(`Seeded ${demo.length} fake demo keys in ${home}`);
