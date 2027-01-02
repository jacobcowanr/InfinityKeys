// Synthetic offline source/wiring checks for Wave 5B Decision #3 and #5 UI/IPC completion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const main = fs.readFileSync(path.join(root, 'src/main/main.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const between = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));

test('wave 5b: migration IPC uses only in-memory gateway usage and allow-lists copy commands', () => {
  assert.match(main, /import \{ UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, universalKeyMigrationNotice, TOOLS \} from '\.\.\/core\/agent-setup\.js'/);
  const status = between(main, "handle('migration:status'", "handle('migration:copyCommand'");
  assert.match(status, /gateway\?\.legacyUniversalUsage\?\.\(\)/);
  assert.doesNotMatch(status, /inventoryLegacyAgentConfigs|readFileSync|process\.env\.HOME/);
  assert.match(status, /\['claude', 'codex', 'opencode', 'hermes', 'dsh'\]\.map\(tool =>/);
  assert.match(status, /TOOLS\[tool\]\.name/);
  assert.match(status, /'infinitykeys configure ' \+ tool/);
  assert.match(status, /'infinitykeys run ' \+ tool/);
  assert.match(status, /internalUniversalKeyRetained: true/);
  assert.match(status, /affectedIntegrations: usage\.affectedIntegrations \|\| \[\]/);
  assert.match(status, /retirementDate: usage\.retirementDate, warning: usage\.warning/);
  assert.match(status, /retirementDate: UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, warning: universalKeyMigrationNotice\(\), affectedIntegrations: \[\]/);

  const copy = between(main, "handle('migration:copyCommand'", "handle('universal:copy'");
  assert.match(copy, /\['claude', 'codex', 'opencode', 'hermes', 'dsh'\]\.includes\(tool\)/);
  assert.match(copy, /throw new Error\('Unknown migration tool'\)/);
  assert.match(copy, /clipboard\.writeText\(`infinitykeys configure \$\{tool\}`\)/);
  assert.doesNotMatch(copy, /copyThenClear/);
});

test('wave 5b: renderer loads migration and write-grant panels safely and resets per profile', () => {
  assert.match(app, /let migrationStatus = null;\nlet writeGrants = \[\];/);
  const reset = between(app, 'function resetProfileView()', 'async function refresh()');
  assert.match(reset, /migrationStatus = null; writeGrants = \[\];/);
  const loader = between(app, 'async function loadAccessPanels()', 'function migrationPanelHTML()');
  assert.match(loader, /if \(!state \|\| state\.locked \|\| state\.sealed\) return;/);
  assert.match(loader, /try \{ migrationStatus = await call\('migration:status'\); \} catch \{ migrationStatus = null; \}/);
  assert.match(loader, /try \{ writeGrants = await call\('writeGrants:list'\); \} catch \{ writeGrants = \[\]; \}/);
  assert.match(loader, /const mp = \$\('#migrationPanel'\); if \(mp\) mp\.innerHTML = migrationPanelHTML\(\);/);
  assert.match(loader, /const wp = \$\('#writeGrantsPanel'\); if \(wp\) wp\.innerHTML = writeGrantsPanelHTML\(\);/);
  assert.match(app, /if \(view === 'agents'\) \{ workspace\.mount\(\); loadAgents\(\); loadWorkflows\(\); loadMcp\(\); loadAccessPanels\(\); \}/);
});

test('wave 5b: migration panel shows retirement date, retained key, disclaimer, live integrations and copyable guides', () => {
  const external = between(app, 'external: `', '    });\n  },');
  assert.match(external, /<div class="panel" id="migrationPanel">\$\{migrationPanelHTML\(\)\}<\/div>/);
  assert.ok(external.indexOf('id="agentsPanel"') < external.indexOf('id="migrationPanel"'), 'migration panel sits under agentsPanel');

  const panel = between(app, 'function migrationPanelHTML()', 'function writeGrantsPanelHTML()');
  assert.match(panel, /retirementDate: '2027-03-31'/);
  assert.match(panel, /ms\.retirementDate/);
  assert.match(panel, /The internal Universal Key is retained \(not deleted\), and existing integrations are not silently broken\./);
  assert.match(panel, /Does not inspect your installed config files\. Run infinitykeys migration-status in a terminal to scan them locally\./);
  assert.match(panel, /No legacy Universal Key requests seen since launch\./);
  assert.match(panel, /ms\.affectedIntegrations/);
  assert.match(panel, /i\.label/);
  assert.match(panel, /i\.count/);
  assert.match(panel, /i\.lastSeenAt/);
  assert.match(panel, /ms\.guides/);
  assert.match(panel, /g\.name/);
  assert.match(panel, /g\.migrateCommand/);
  assert.match(panel, /g\.runCommand/);
  assert.match(panel, /data-act="copyMigrateCmd" data-tool="\$\{esc\(g\.tool\)\}"/);
  assert.match(panel, /tr\('Copy command'\)/);
  assert.match(app, /case 'copyMigrateCmd': await safely\(\(\) => call\('migration:copyCommand', b\.dataset\.tool\), tr\('Command copied'\)\); return;/);
});

test('wave 5b: write grants panel labels legacy global access, lists statuses, revokes, and creates only allow-listed grants', () => {
  const writePanel = between(app, "data-i18n=\"When an agent changes the vault\"", 'id="agentServerControl"');
  assert.match(writePanel, /<div id="writeGrantsPanel">\$\{writeGrantsPanelHTML\(\)\}<\/div>/);

  const panel = between(app, 'function writeGrantsPanelHTML()', '// ---------------------------------------------------------------- views');
  assert.match(panel, /state\.settings\.agentWriteAccess === 'on'/);
  assert.match(panel, /Global broad access is enabled \(legacy\)\. Replace it with per-agent, per-action expiring grants below, then switch back to Ask before writes\./);
  assert.match(panel, /g\.revokedAt/);
  assert.match(panel, /Date\.parse\(g\.expiresAt\)/);
  assert.match(panel, /'Active'/);
  assert.match(panel, /'Revoked'/);
  assert.match(panel, /'Expired'/);
  assert.match(panel, /g\.lastUsedAt/);
  assert.match(panel, /g\.note/);
  assert.match(panel, /data-act="revokeWriteGrant" data-id="\$\{esc\(g\.id\)\}"/);
  assert.match(panel, /id="wgAgent"/);
  assert.match(panel, /placeholder="mcp"/);
  assert.match(panel, /id="wgNote"/);
  assert.match(panel, /data-act="createWriteGrant"/);
  assert.match(panel, /Grant access/);
  assert.match(panel, /Guardrail changes always ask for approval\. Scoped grants never unlock guardrails or raw secrets\./);

  const actionSource = between(panel, 'id="wgAction"', '].map(a =>');
  const actions = [...actionSource.matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(actions, ['add_key', 'import_keys', 'set_chain', 'create_scoped_key', 'revoke_scoped_key', 'scan_folders', 'set_rotation', 'set_combo', 'change_cache']);
  assert.ok(!actions.includes('*'));
  assert.ok(!actions.includes('change_guardrails'));
  assert.doesNotMatch(actionSource, /\*|change_guardrails/);

  const daysSelect = between(panel, 'id="wgDays"', '</select>');
  assert.deepEqual([...daysSelect.matchAll(/<option value="(\d+)"/g)].map(m => m[1]), ['1', '7', '30', '90']);
  assert.match(daysSelect, /1 day/);
  assert.match(daysSelect, /7 days/);
  assert.match(daysSelect, /30 days/);
  assert.match(daysSelect, /90 days/);

  const create = between(app, "case 'createWriteGrant':", "case 'revokeWriteGrant':");
  assert.match(create, /new Date\(Date\.now\(\) \+ Number\(days\) \* 86_400_000\)\.toISOString\(\)/);
  assert.match(create, /call\('writeGrants:create', \{ agent, action, expiresAt, note \}\)/);
  assert.match(create, /safely\(/);
  assert.match(create, /writeGrants = await call\('writeGrants:list'\)/);
  assert.match(create, /return render\(\)/);
  const revoke = between(app, "case 'revokeWriteGrant':", "case 'impCommit':");
  assert.match(revoke, /call\('writeGrants:revoke', b\.dataset\.id\)/);
  assert.match(revoke, /tr\('Write grant revoked'\)/);
  assert.match(revoke, /writeGrants = await call\('writeGrants:list'\)/);
  assert.match(revoke, /return render\(\)/);
});
