#!/usr/bin/env node
// Headless CLI: run the gateway without the app, check keys, run the monitor.
//   infinitykeys gateway | check | health | usage | scan | reminders | monitor | mcp-config | precommit
import { Vault, regLabel, isRetired } from '../core/vault.js';
import { buildRegister } from '../core/register.js';
import { unlockFromEnv, unlockWithPassphrase, WRONG_PASSPHRASE } from '../core/crypto.js';
import { createGateway } from '../core/gateway.js';
import { checkAllKeys } from '../core/checker.js';
import { healthReport } from '../core/health.js';
import { runMonitor, mcpSnippets } from '../agent/monitor.js';
import { usageSummary, capStatus } from '../core/usage.js';
import { scanForLeaks, publicFinding } from '../core/leakscan.js';
import { dueKeys } from '../core/reminders.js';
import { detectInterfaces } from '../core/net.js';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { resolveProfileArg, stripProfileArg, listProfiles } from '../core/profiles.js';

// --profile <id or name> (or INFINITYKEYS_PROFILE) picks the profile; default is the app's active profile.
let profile;
try { profile = resolveProfileArg(process.argv, process.env); } catch (e) { console.error(e.message); process.exit(1); }
process.argv.splice(0, process.argv.length, ...stripProfileArg(process.argv));
const cmd = process.argv[2] || 'help';

if (cmd === 'profiles') {
  const { active, profiles } = listProfiles();
  for (const p of profiles) console.log(`${p.id === profile ? '*' : ' '} ${p.id.padEnd(24)} ${p.name}${p.id === active ? '  (active in the app)' : ''}${Number.isInteger(p.keyCount) ? `  ${p.keyCount} keys` : ''}`);
  process.exit(0);
}

if (cmd === 'precommit') {
  // Called by the git pre-commit hook InfinityKeys installs. Blocks the commit if staged files contain an API key.
  const { scanStaged } = await import('../core/hooks.js');
  const crypto = await import('node:crypto');
  let vaultHashes = new Set();
  try { vaultHashes = new Set(new Vault().read().keys.map(k => crypto.createHash('sha256').update(k.secret).digest('hex'))); } catch {}
  const found = scanStaged(process.cwd(), { vaultHashes });
  if (found.length) {
    console.error('InfinityKeys: this commit contains API keys:');
    for (const f of found) console.error(`  ${f.file}:${f.line}  ${f.provider}  ${f.masked}${f.inVault ? '  (stored in your vault)' : ''}`);
    console.error('Remove them (use env vars or the InfinityKeys universal key), or bypass once with git commit --no-verify.');
    process.exit(1);
  }
  process.exit(0);
}

// A passphrase-protected profile must be unlocked first: INFINITYKEYS_PASSPHRASE, else a hidden prompt on a terminal.
{
  const st = unlockFromEnv();
  if (st === 'wrong') { console.error('INFINITYKEYS_PASSPHRASE is wrong for this profile.'); process.exit(1); }
  if (st === 'needs-passphrase') {
    if (!process.stdin.isTTY) { console.error('This profile\'s vault is passphrase-protected. Set INFINITYKEYS_PASSPHRASE, or run this in a terminal to be prompted.'); process.exit(1); }
    const pass = await promptHidden('Vault passphrase: ');
    try { unlockWithPassphrase(pass); }
    catch (e) { console.error(e.message === WRONG_PASSPHRASE ? 'Wrong passphrase.' : e.message); process.exit(1); }
  }
}

/** Read a line from the terminal without echoing it. */
function promptHidden(question) {
  return new Promise((resolve) => {
    const stdin = process.stdin; process.stderr.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let buf = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n' || c === '\u0004') { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); process.stderr.write('\n'); return resolve(buf); }
        if (c === '\u0003') { stdin.setRawMode(false); process.stderr.write('\n'); process.exit(130); }
        if (c === '\u007f' || c === '\b') buf = buf.slice(0, -1); else buf += c;
      }
    };
    stdin.on('data', onData);
  });
}

const vault = new Vault().init();

if (cmd === 'gateway') {
  const arg = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : ''; };
  const fbSec = Number(arg('--first-byte-sec'));
  const gw = createGateway({ vault, ...(Number.isFinite(fbSec) && fbSec > 0 ? { firstByteMs: { stream: fbSec * 1000, plain: fbSec * 1000 } } : {}) });
  const n = vault.getSettings().network || {};
  const live = new Set(detectInterfaces(os.networkInterfaces()).map(i => i.address));
  const extra = n.enabled ? (n.hosts || []).filter(h => live.has(h)) : [];
  const port = await gw.start(vault.getSettings().gatewayPort, { extraHosts: extra });
  console.log(`InfinityKeys gateway on ${gw.hosts.map(h => `http://${h}:${port}`).join(', ')}  (chat: /v1, Anthropic: /anthropic)`);
  gw.onEvent(e => console.log(`[${e.at}] ${e.type} ${e.key || ''} ${e.attempts?.length ? `after ${e.attempts.length} failed` : ''}`));
} else if (cmd === 'check') {
  for (const r of await checkAllKeys(vault)) console.log(`${r.state.padEnd(13)} ${r.name} (${r.provider}) ${r.httpStatus ?? ''} ${r.message}`);
} else if (cmd === 'health') {
  console.log(JSON.stringify(healthReport(vault), null, 2));
} else if (cmd === 'monitor') {
  // Uses the agent picked on the app's Agent Monitor page. "universal" needs the app's gateway to be running.
  const st = vault.getSettings();
  const r = await runMonitor({ vault, gateway: { baseUrl: `http://127.0.0.1:${st.gatewayPort}`, key: st.universalKey }, onOutput: s => process.stdout.write(s) });
  if (!r.ok) console.error(r.output);
  process.exitCode = r.ok ? 0 : 1;
} else if (cmd === 'usage') {
  console.log(JSON.stringify({ ...usageSummary(process.argv[3] || 'today'), caps: capStatus(vault.getSettings().caps) }, null, 2));
} else if (cmd === 'scan') {
  const paths = process.argv.slice(3).filter(a => !a.startsWith('--'));
  const r = await scanForLeaks({ roots: paths.length ? paths : undefined, includeGitHistory: process.argv.includes('--git'), vault });
  for (const f of r.findings.map(publicFinding)) console.log(`${f.vaultKey ? `copy of ${f.vaultKey}` : 'NOT IN VAULT'}\t${f.provider || '?'}\t${f.masked}\t${f.file}:${f.line}`);
  console.error(`${r.stats.findings} finding(s) in ${r.stats.filesScanned} files (${r.stats.durationMs} ms). Files were not modified.`);
} else if (cmd === 'reminders') {
  for (const r of dueKeys(vault.read().keys, { leadDays: Number(process.argv[3]) || vault.getSettings().reminderLeadDays || 7 })) console.log(`${r.overdue ? 'OVERDUE' : `${r.daysLeft}d`}\t${r.kind}\t${r.name}\t${r.keyPageUrl || ''}`);
} else if (cmd === 'list') {
  for (const k of vault.listKeys()) {
    const life = k.lifecycle && k.lifecycle !== 'active' ? `[${k.lifecycle}] ` : '';
    console.log(`${(regLabel(k.regNo) || '-').padEnd(6)} ${(k.status?.state || 'unchecked').padEnd(14)} ${life}${k.name} (${k.provider}) ${k.masked}${k.purpose ? `  · ${k.purpose}` : ''}`);
  }
} else if (cmd === 'register') {
  // Metadata-only key register (Markdown). No secrets, not even masked ones.
  vault.assignRegisterNumbers();
  const profileName = listProfiles().profiles.find(p => p.id === profile)?.name || 'Default';
  const md = buildRegister(vault.read(), { profileName });
  const dest = process.argv[3];
  if (dest) { fs.writeFileSync(path.resolve(dest), md, { mode: 0o600 }); console.log(`Wrote the key register (${vault.read().keys.length} keys, no secrets) to ${path.resolve(dest)}`); }
  else process.stdout.write(md);
} else if (cmd === 'add') {
  const arg = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : ''; };
  const secret = process.env.INFINITYKEYS_SECRET || '';
  if (!secret) { console.error('Set INFINITYKEYS_SECRET (do not pass the secret on the command line).'); process.exitCode = 1; }
  else {
    const k = vault.addKey({ name: arg('--name') || 'key', provider: arg('--provider') || 'custom', secret, notes: arg('--notes') || '' });
    console.log(`added ${k.name} ${k.masked}`);
  }
} else if (cmd === 'delete') {
  const ref = process.argv[3];
  const k = ref && vault.getKey(ref);
  if (!k) { console.error('usage: infinitykeys delete <id or name>'); process.exitCode = 1; }
  else { vault.removeKey(k.id); console.log(`deleted ${k.name}`); }
} else if (cmd === 'export') {
  const dest = process.argv[3] || 'infinitykeys-export.json';
  fs.writeFileSync(dest, JSON.stringify(vault.listKeys(), null, 2) + '\n', { mode: 0o600 });
  console.log(`Wrote ${vault.listKeys().length} masked keys to ${dest}`);
} else if (cmd === 'env') {
  // Writes every raw secret, so the destination must be explicit and outside any git work tree.
  const want = process.argv[3];
  if (!want) { console.error('usage: infinitykeys env <file>   (an explicit path is required; it must not be inside a git repository)'); process.exit(1); }
  const dest = path.resolve(want);
  const repo = gitWorkTreeOf(path.dirname(dest));
  if (repo) { console.error(`Refusing to write raw secrets inside the git work tree ${repo}. Pick a path outside any repository.`); process.exit(1); }
  // Superseded / revoked keys are left out: a retired key should never be handed to an app.
  const lines = vault.read().keys.filter(k => !isRetired(k)).map(k => {
    const env = String(k.name || k.provider).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '') || 'KEY';
    return `${env.endsWith('_API_KEY') || env.endsWith('_TOKEN') ? env : env + '_API_KEY'}=${k.secret}`;
  });
  fs.writeFileSync(dest, lines.join('\n') + (lines.length ? '\n' : ''), { mode: 0o600 });
  console.log(`Wrote ${lines.length} assignments to ${dest} (mode 600). Values not printed.`);
} else if (cmd === 'mcp-config') {
  const s = mcpSnippets();
  console.log(`Hermes Agent:\n${s.hermesYaml}\n\nClaude Code:\n  ${s.claudeCode}\n\nJSON (Claude Desktop, Cursor, etc.):\n${s.json}`);
} else {
  console.log('usage: infinitykeys <gateway [--first-byte-sec <n>]|check|health|usage [today|month|all]|scan [paths…] [--git]|reminders [days]|monitor|mcp-config|precommit|profiles|list|register [file]|add --name --provider [--notes]|delete <id or name>|export [file]|env <file>>   [--profile <id or name>]');
}

/** Nearest ancestor folder (including dir itself) that contains .git, or null. */
function gitWorkTreeOf(dir) {
  let d = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}
