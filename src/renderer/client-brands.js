// Local, allowlisted client marks. The app does not fetch logos or expose vault activity to brand sites.
const MARKS = Object.freeze({
  'claude-code': 'claude', claudeCode: 'claude', json: 'claude',
  codex: 'codex', codexToml: 'codex',
  'gemini-cli': 'gemini', gemini: 'gemini',
  cursor: 'cursor', cursorJson: 'cursor',
  hermes: 'hermes', hermesYaml: 'hermes', openclaw: 'openclaw',
  opencode: 'opencode', grokToml: 'grok', zcode: 'zcode',
  aider: 'aider', continue: 'continue', cline: 'cline', antigravity: 'antigravity', agy: 'antigravity',
});

// Clients with no bundled artwork get short initials, never a fetched logo.
const TEXT_MARKS = Object.freeze({ n8n: 'n8n', langgraph: 'LG', crewai: 'CR', 'openai-agents': 'OA', 'google-adk': 'ADK', 'ms-agent-framework': 'MAF', rooCode: 'ROO', kiro: 'KI', lmStudio: 'LM', qwenCode: 'QW', copilotCli: 'GH', amazonQ: 'Q', warp: 'WP', jetbrains: 'JB' });

export function clientBrand(id) {
  if (Object.hasOwn(MARKS, id)) return { src: `assets/clients/${MARKS[id]}.png` };
  // DSH doesn't use the DeepSeek company mark; the generic setup has no brand.
  if (Object.hasOwn(TEXT_MARKS, id)) return { text: TEXT_MARKS[id] };
  return { text: id === 'dsh' || id === 'dshYaml' ? 'DSH' : id === 'otherMcp' ? 'MCP' : 'API' };
}


/** Sort named products without mutating the catalog; keep the generic setup last. */
export function orderClientCards(clients, locale = 'en') {
  const names = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  return [...clients].sort((a, b) =>
    Number(a.id === 'generic') - Number(b.id === 'generic') || names.compare(a.name, b.name));
}
