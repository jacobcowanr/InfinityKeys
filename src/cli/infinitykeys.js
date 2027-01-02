#!/usr/bin/env node
// Headless CLI: run the gateway without the app, check keys, run the monitor.
//   infinitykeys gateway | check | health | usage | scan | reminders | monitor | mcp-config | precommit | migration-status
import { Vault, vaultSecrets, regLabel, isRetired } from '../core/vault.js';
import { buildRegister } from '../core/register.js';
import { unlockFromEnv, unlockWithPassphrase, WRONG_PASSPHRASE } from '../core/crypto.js';
import { createGateway } from '../core/gateway.js';
import { checkAllKeys } from '../core/checker.js';
import { healthReport } from '../core/health.js';
import { runMonitor, mcpSnippets } from '../agent/monitor.js';
import { usageSummary, capStatus, onUsageRepair } from '../core/usage.js';
import { scanForLeaks, publicFinding } from '../core/leakscan.js';
import { dueKeys } from '../core/reminders.js';
import { detectInterfaces, canBindRemoteHost, fetchSameOrigin } from '../core/net.js';
import { isBundledTrustedProvider } from '../core/providers.js';
import { vaultFile } from '../core/paths.js';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveProfileArg, stripProfileArg, listProfiles } from '../core/profiles.js';
import { UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, universalKeyMigrationNotice, inventoryLegacyAgentConfigs } from '../core/agent-setup.js';
import { writePrivate, gitWorkTreeOf, buildExport, toDotEnv } from '../core/exporter.js';

// A short message instead of a stack trace. INFINITYKEYS_DEBUG=1 shows where it came from.
process.on('uncaughtException', e => {
  console.error(process.env.INFINITYKEYS_DEBUG ? e : e?.code === 'EADDRINUSE'
    ? `Port ${e.port} is already in use. The InfinityKeys app may be running its gateway on it: quit the app, or choose another port in its settings.`
    : `InfinityKeys: ${e?.message || e}`);
  process.exit(1);
});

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

// Catalog inspection needs neither vault access nor the active profile's passphrase.
if (cmd === 'hosted-catalog') {
  const args = process.argv.slice(3);
  if (args.length > 1 || args.some(x => !['nous', 'openrouter'].includes(x))) {
    console.error('Usage: infinitykeys hosted-catalog [nous|openrouter]');
    process.exit(1);
  }
  const { listHostedFreeCandidates } = await import('../core/hosted-workflow.js');
  const results = await Promise.all((args.length ? args : ['nous', 'openrouter']).map(p => listHostedFreeCandidates(p)));
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.every(x => x.catalogPricingVerified) ? 0 : 1);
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
// Unlock material is consumed once and should not be inherited by anything this process starts.
delete process.env.INFINITYKEYS_PASSPHRASE;
const importSecret = process.env.INFINITYKEYS_SECRET || '';
delete process.env.INFINITYKEYS_SECRET;

if (cmd === 'precommit') {
  // Called by the git pre-commit hook InfinityKeys installs. Blocks the commit if staged files contain an API key.
  const { scanStaged } = await import('../core/hooks.js');
  let vaultHashes = new Set();
  try { vaultHashes = new Set(new Vault().read().keys.map(k => crypto.createHash('sha256').update(k.secret).digest('hex'))); }
  catch {
    console.error('InfinityKeys: the vault could not be read, so this commit was not checked for stored API keys, and was stopped.');
    process.exit(1);
  }
  const skipped = [];
  const found = scanStaged(process.cwd(), { vaultHashes, onSkip: name => skipped.push(name) });
  const safeName = (s) => String(s).replace(/[\u0000-\u001f\u007f-\u009f]/g, '?');
  if (skipped.length) console.error(`InfinityKeys: not checked for API keys, because they are over 1 MB: ${skipped.map(safeName).join(', ')}`);
  if (found.length) {
    console.error('InfinityKeys: this commit contains API keys:');
    for (const f of found) console.error(`  ${safeName(f.file)}:${f.line}  ${f.provider}  ${f.masked}${f.inVault ? '  (stored in your vault)' : ''}`);
    console.error('Remove them (use env vars or the InfinityKeys universal key), or bypass once with git commit --no-verify.');
    process.exit(1);
  }
  process.exit(0);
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

function readBoundedMediaFile(file, maxBytes, sizeError) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
  try {
    const meta = fs.fstatSync(fd);
    if (!meta.isFile()) throw new Error('Use a regular local file.');
    if (meta.size > maxBytes) throw new Error(sizeError);
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (!read) break;
      length += read;
    }
    if (length > maxBytes) throw new Error(sizeError);
    return buffer.subarray(0, length);
  } finally { fs.closeSync(fd); }
}

/** Prove the listener on baseUrl holds universalKey before sending it or any input to that local port. */
async function assertLocalGateway(baseUrl, universalKey, fetchImpl = fetch) {
  const challenge = crypto.randomBytes(32).toString('base64url');
  const r = await fetchSameOrigin(fetchImpl, `${String(baseUrl).replace(/\/+$/, '')}/health`, {
    headers: { 'X-InfinityKeys-Challenge': challenge }, signal: AbortSignal.timeout(2500)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const proof = String(r.headers.get('x-infinitykeys-proof') || '').trim();
  const want = crypto.createHmac('sha256', String(universalKey)).update(`infinitykeys-gateway-health-v1:${challenge}`).digest();
  const got = Buffer.from(proof, proof.length === want.length * 2 ? 'hex' : 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new Error('The local listener did not prove it is the InfinityKeys gateway.');
}

const vault = new Vault().init();
try { vault.read(); } catch (e) {
  console.error(`The vault could not be opened: ${vaultFile()}\nIt may be damaged, or its key is missing. Nothing was changed. To go on, put back a copy of that file, or restore a backup in the app.`);
  if (process.env.INFINITYKEYS_DEBUG) console.error(e);
  process.exit(1);
}
if (cmd === 'gateway') {
  // End properly when stopped, so the last few seconds of usage are saved too.
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) process.once(signal, () => process.exit(code));
  onUsageRepair(r => console.error(`The usage file was damaged${r.from ? ' and has been put back from the last good copy' : ', and there was no copy to put back. Spending counts from zero'}. The damaged file is kept as ${r.kept}.`));
  const gw = createGateway({ vault });
  const n = vault.getSettings().network || {};
  const live = new Set(detectInterfaces(os.networkInterfaces()).map(i => i.address));
  const extra = n.enabled ? (n.hosts || []).filter(h => live.has(h) && canBindRemoteHost(h)) : [];
  const port = await gw.start(vault.getSettings().gatewayPort, { extraHosts: extra });
  console.log(`InfinityKeys gateway on ${gw.hosts.map(h => `http://${h.includes(':') ? `[${h}]` : h}:${port}`).join(', ')}  (chat: /v1, Anthropic: /anthropic)`);
  gw.onEvent(e => console.log(`[${e.at}] ${e.type} ${e.key || ''} ${e.attempts?.length ? `after ${e.attempts.length} failed` : ''}`));
} else if (cmd === 'check') {
  for (const r of await checkAllKeys(vault)) console.log(`${r.state.padEnd(13)} ${r.name} (${r.provider}) ${r.httpStatus ?? ''} ${r.message}`);
} else if (cmd === 'health') {
  console.log(JSON.stringify(healthReport(vault), null, 2));
} else if (cmd === 'monitor') {
  // Uses the agent picked on the app's Agent Monitor page. "universal" needs the app's gateway to be running.
  const st = vault.getSettings();
  const choice = st.monitor || {};
  if (!choice.agent || choice.agent === 'universal') {
    try { await assertLocalGateway(`http://127.0.0.1:${st.gatewayPort}`, st.universalKey); }
    catch {
      console.error(`The InfinityKeys gateway isn't answering on http://127.0.0.1:${st.gatewayPort}. Open the InfinityKeys app, or run "infinitykeys gateway" in another terminal.`);
      process.exit(1);
    }
  }
  const r = await runMonitor({ vault, gateway: { baseUrl: `http://127.0.0.1:${st.gatewayPort}`, key: st.universalKey }, onOutput: s => process.stdout.write(s) });
  if (!r.ok) console.error(r.output);
  process.exitCode = r.ok ? 0 : 1;
} else if (cmd === 'migration-status') {
  const st = vault.getSettings();
  const integrations = inventoryLegacyAgentConfigs({ universalKey: st.universalKey, env: process.env });
  console.log(JSON.stringify({ retirementDate: UNIVERSAL_KEY_AGENT_RETIREMENT_DATE, warning: universalKeyMigrationNotice(), internalUniversalKeyRetained: true, integrations }, null, 2));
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
  if (dest) { writePrivate(dest, md); console.log(`Wrote the key register (${vault.read().keys.length} keys, no secrets) to ${path.resolve(dest)}`); }
  else process.stdout.write(md);
} else if (cmd === 'add') {
  const arg = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : ''; };
  const secret = importSecret;
  if (!secret) { console.error('Set INFINITYKEYS_SECRET (do not pass the secret on the command line).'); process.exitCode = 1; }
  else {
    const explicitProvider = process.argv.includes('--provider');
    const provider = arg('--provider') || 'custom';
    const confirmed = explicitProvider && (isBundledTrustedProvider(provider) || process.argv.includes('--confirm-destination'));
    const k = vault.addKey({ name: arg('--name') || 'key', provider, secret, notes: arg('--notes') || '',
      destinationConfirmed: confirmed, destinationSource: !explicitProvider ? 'inferred' : isBundledTrustedProvider(provider) ? 'bundled' : 'user' });
    console.log(`added ${k.name} ${k.masked}`);
    if (!confirmed) console.log('Destination unconfirmed. Confirm this destination before checks or routing send the key.');
  }
} else if (cmd === 'delete') {
  const ref = process.argv[3];
  const found = vault.matchKeys(ref);
  if (found.length === 1) { vault.removeKey(found[0].id); console.log(`deleted ${found[0].name}`); }
  else {
    process.exitCode = 1;
    if (!ref) console.error('usage: infinitykeys delete <number, id or name>   (numbers such as K-002 are in: infinitykeys list)');
    else if (!found.length) console.error(`There is no key "${ref}". Nothing was deleted. See: infinitykeys list`);
    else {
      vault.assignRegisterNumbers();   // keys from an old version may not have one yet
      const ids = new Set(found.map(k => k.id));
      const lines = vault.listKeys().filter(k => ids.has(k.id)).map(k => `  ${regLabel(k.regNo)}  ${k.name} (${k.provider}) ${k.masked}  id ${k.id}`);
      console.error(`${found.length} keys match "${ref}". Nothing was deleted. Say which one, by its number or its id:\n${lines.join('\n')}`);
    }
  }
} else if (cmd === 'export') {
  const dest = process.argv[3] || 'infinitykeys-export.json';
  writePrivate(dest, JSON.stringify(vault.listKeys(), null, 2) + '\n');
  console.log(`Wrote ${vault.listKeys().length} masked keys to ${dest}`);
} else if (cmd === 'env') {
  // Writes every raw secret, so the destination must be explicit and outside any git work tree.
  const want = process.argv[3];
  if (!want) { console.error('usage: infinitykeys env <file>   (an explicit path is required; it must not be inside a git repository)'); process.exit(1); }
  const dest = path.resolve(want);
  const repo = gitWorkTreeOf(path.dirname(dest));
  if (repo) { console.error(`Refusing to write raw secrets inside the git work tree ${repo}. Pick a path outside any repository.`); process.exit(1); }
  // Superseded / revoked keys are left out: a retired key should never be handed to an app.
  const payload = buildExport({ keys: vault.read().keys.filter(k => !isRetired(k)) });
  writePrivate(dest, toDotEnv(payload, { notes: false }));
  console.log(`Wrote ${payload.keys.length} assignments to ${dest} (${process.platform === 'win32' ? 'private to your user folder' : 'mode 600'}). Values not printed.`);
} else if (cmd === 'prompt-budget') {
  const [operation, file, out, extra] = process.argv.slice(3);
  try {
    if (!file || !['preview','compact','evaluate','diagnose','compare'].includes(operation) || extra || (operation === 'compact' ? !out : out)) {
      throw new Error('Usage: infinitykeys prompt-budget <preview|evaluate|diagnose|compare> <plan.json> or prompt-budget compact <plan.json> <new-file.json>.');
    }
    const raw = readBoundedMediaFile(file, 2 * 1024 * 1024, 'Provide a JSON file of 2 MiB or less.');
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { throw new Error('The prompt plan is not valid JSON.'); }
    if (operation === 'compare') {
      const { evaluateLocalPromptAnswers } = await import('../core/local-prompt-evaluation.js');
      console.log(JSON.stringify(await evaluateLocalPromptAnswers(payload), null, 2));
    } else {
      const { previewPromptBudget, compactPromptContext, evaluatePromptCandidate, diagnosePromptBudget } = await import('../core/prompt-budget.js');
      if (operation !== 'compact') {
        const inspect = { preview: previewPromptBudget, evaluate: evaluatePromptCandidate, diagnose: diagnosePromptBudget }[operation];
        console.log(JSON.stringify(inspect(payload), null, 2));
      } else {
        if (gitWorkTreeOf(path.dirname(path.resolve(out)))) throw new Error('Choose an output path outside Git; the result contains your original text.');
        const { plan, summary } = compactPromptContext(payload);
        writePrivate(out, JSON.stringify(plan, null, 2) + '\n', { replace: false });
        console.log(JSON.stringify(summary, null, 2));
      }
    }
  } catch (e) { console.error(`Prompt budget: ${e.message}`); process.exitCode = 1; }
} else if (cmd === 'hosted-preview') {
  try {
    const { previewOpenRouterFreeWorkflow } = await import('../core/hosted-workflow.js');
    console.log(JSON.stringify(await previewOpenRouterFreeWorkflow(process.argv.slice(3)), null, 2));
  } catch (e) { console.error(`Hosted preview: ${e.message}`); process.exitCode = 1; }
} else if (cmd === 'network-doctor') {
  const { inspectRemoteAccess } = await import('../core/network-doctor.js');
  console.log(JSON.stringify(inspectRemoteAccess(vault.getSettings().network, os.networkInterfaces()), null, 2));
} else if (cmd === 'video-text') {
  try {
    const [file, style, extra] = process.argv.slice(3);
    const ext = file && path.extname(file).toLowerCase();
    if (!['.avi', '.mp4', '.mov'].includes(ext) || extra || (style && style !== '--plain')) {
      throw new Error('Usage: infinitykeys video-text <input.avi|input.mp4|input.mov> [--plain]');
    }
    const { LOCAL_VIDEO_TEXT_PATH, LOCAL_VIDEO_TEXT_MAX_BODY } = await import('../core/local-video-text.js');
    const raw = ext === '.avi'
      ? readBoundedMediaFile(file, LOCAL_VIDEO_TEXT_MAX_BODY, 'The video exceeds 16 MiB.')
      : await import('../core/local-video-convert.js').then(m => m.convertLocalVideo(file, { signal: AbortSignal.timeout(45000) }));
    const { gatewayPort, universalKey } = vault.getSettings();
    await assertLocalGateway(`http://127.0.0.1:${gatewayPort}`, universalKey);
    const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${gatewayPort}${LOCAL_VIDEO_TEXT_PATH}`, {
      method: 'POST', headers: { 'Content-Type': 'video/x-msvideo', Authorization: `Bearer ${universalKey}` },
      body: raw, signal: AbortSignal.timeout(65000)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || `HTTP ${response.status}`);
    if (style === '--plain') {
      const { validVideoTextResult } = await import('../core/local-video-text.js');
      if (!validVideoTextResult(result)) throw new Error('The gateway returned an invalid video result.');
      for (const { timestampMs, text } of result.frames) {
        const pad = (value, width) => String(value).padStart(width, '0');
        const stamp = `${pad(Math.floor(timestampMs / 60000), 2)}:${pad(Math.floor(timestampMs % 60000 / 1000), 2)}.${pad(timestampMs % 1000, 3)}`;
        // OCR is untrusted: prevent terminal controls and bidi markers while preserving line breaks.
        const visible = text.split('\n').map(line => line.replace(/[\p{Cc}\p{Cf}]/gu, '')).join('\n').trim();
        console.log(`[${stamp}] ${visible || '(no text detected)'}\n`);
      }
    } else console.log(JSON.stringify(result, null, 2));
  } catch (e) { console.error(`Video text recognition failed: ${e.message}`); process.exitCode = 1; }
} else if (cmd === 'image-caption') {
  try {
    const [file, option, model, extra] = process.argv.slice(3);
    if (!file || option !== '--model' || !model || extra) throw new Error('Usage: infinitykeys image-caption <photo.png|photo.jpg> --model <installed-vision-tag>');
    const { captionLocalImageFile } = await import('../core/local-caption-workflow.js');
    const current = vault.read();
    const secrets = vaultSecrets(current);
    const answer = await captionLocalImageFile(file, { model, guardrails: current.settings.guardrails, secrets });
    console.log(JSON.stringify(answer, null, 2));
  } catch (e) { console.error(`Image captioning failed: ${e.message}`); process.exitCode = 1; }
} else if (cmd === 'image-text' || cmd === 'image-labels') {
  try {
    const [file, extra] = process.argv.slice(3);
    const type = file && new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg']]).get(path.extname(file).toLowerCase());
    if (!type || extra) throw new Error(`Usage: infinitykeys ${cmd} <input.png|input.jpg>`);
    const [endpoint, maxBytes] = cmd === 'image-labels'
      ? await import('../core/local-image-labels.js').then(m => [m.LOCAL_IMAGE_LABELS_PATH, m.IMAGE_LABELS_MAX_BYTES])
      : await import('../core/local-image-text.js').then(m => [m.LOCAL_IMAGE_TEXT_PATH, m.IMAGE_MAX_BYTES]);
    const raw = readBoundedMediaFile(file, maxBytes, 'The image exceeds 8 MiB.');
    const { gatewayPort, universalKey } = vault.getSettings();
    await assertLocalGateway(`http://127.0.0.1:${gatewayPort}`, universalKey);
    const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${gatewayPort}${endpoint}`, {
      method: 'POST', headers: { 'Content-Type': type, Authorization: `Bearer ${universalKey}` },
      body: raw, signal: AbortSignal.timeout(35000)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error?.message || `HTTP ${response.status}`);
    console.log(JSON.stringify(result, null, 2));
  } catch (e) { console.error(`${cmd === 'image-labels' ? 'Image labeling' : 'Image text recognition'} failed: ${e.message}`); process.exitCode = 1; }
} else if (cmd === 'transcribe') {
  const file = process.argv[3];
  if (!file) { console.error('usage: infinitykeys transcribe <input.wav|input.mp3|input.aiff>'); process.exitCode = 1; }
  else {
    try {
      const types = new Map([['.wav','audio/wav'],['.mp3','audio/mpeg'],['.aiff','audio/aiff'],['.aif','audio/aiff']]);
      const type = types.get(path.extname(file).toLowerCase());
      if (!type) throw new Error('Use a WAV, MP3, or AIFF audio file.');
      const { LOCAL_TRANSCRIBE_PATH, LOCAL_TRANSCRIBE_MAX_BODY } = await import('../core/local-transcription.js');
      const raw = readBoundedMediaFile(file, LOCAL_TRANSCRIBE_MAX_BODY, 'Input must be an audio file of no more than 16 MiB.');
      const { gatewayPort, universalKey } = vault.getSettings();
      await assertLocalGateway(`http://127.0.0.1:${gatewayPort}`, universalKey);
      const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${gatewayPort}${LOCAL_TRANSCRIBE_PATH}`, {
        method: 'POST', headers: { 'Content-Type': type, Authorization: `Bearer ${universalKey}` },
        body: raw, signal: AbortSignal.timeout(125000)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message || `HTTP ${response.status}`);
      console.log(JSON.stringify(result, null, 2));
    } catch (e) { console.error(`Transcription failed: ${e.message}`); process.exitCode = 1; }
  }
} else if (cmd === 'speech') {
  const [, , , file, out] = process.argv;
  if (!file || !out || !out.toLowerCase().endsWith('.wav')) {
    console.error('usage: infinitykeys speech <input.txt> <new-output.wav>');
    process.exitCode = 1;
  } else {
    try {
      const { LOCAL_SPEECH_PATH, LOCAL_SPEECH_MAX_TEXT, isWav, speechText } = await import('../core/local-speech.js');
      const input = speechText({ input: readBoundedMediaFile(file, LOCAL_SPEECH_MAX_TEXT, 'Input must be a text file of 1600 bytes or less.').toString('utf8') });
      if (fs.existsSync(out)) throw new Error('Output already exists; choose a new .wav filename.');
      if (gitWorkTreeOf(path.dirname(path.resolve(out)))) throw new Error('Choose an audio output path outside the Git work tree.');
      const { gatewayPort, universalKey } = vault.getSettings();
      await assertLocalGateway(`http://127.0.0.1:${gatewayPort}`, universalKey);
      const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${gatewayPort}${LOCAL_SPEECH_PATH}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${universalKey}` },
        body: JSON.stringify({ input }), signal: AbortSignal.timeout(50000)
      });
      if (!response.ok) throw new Error((await response.json()).error?.message || `HTTP ${response.status}`);
      const wav = Buffer.from(await response.arrayBuffer());
      if (!isWav(wav)) throw new Error('The gateway did not return WAV audio.');
      writePrivate(out, wav, { replace: false });
      console.log(`Wrote WAV audio to ${out}`);
    } catch (e) { console.error(`Speech failed: ${e.message}`); process.exitCode = 1; }
  }
} else if (cmd === 'pipeline' || cmd === 'fusion') {
  const [op, file] = process.argv.slice(3);
  if (!['preview', 'run'].includes(op) || !file) {
    console.error(`usage: infinitykeys ${cmd} <preview|run> <request.json>`);
    process.exitCode = 1;
  } else {
    try {
      const { LOCAL_PIPELINE_BODY_MAX } = await import('../core/local-pipeline.js');
      const body = readBoundedMediaFile(file, LOCAL_PIPELINE_BODY_MAX, 'Pipeline request must be a JSON file no larger than 64 KiB.');
      const { gatewayPort, universalKey } = vault.getSettings();
      await assertLocalGateway(`http://127.0.0.1:${gatewayPort}`, universalKey);
      const response = await fetchSameOrigin(fetch, `http://127.0.0.1:${gatewayPort}/infinitykeys/${cmd === 'fusion' ? 'fusion' : 'pipelines'}/${op}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${universalKey}` },
        body, signal: AbortSignal.timeout(cmd === 'fusion' ? 145000 : 100000)
      });
      const result = await response.json();
      if (!response.ok) {
        console.error(JSON.stringify(result.error || { message: `HTTP ${response.status}` }));
        process.exitCode = 1;
      } else console.log(JSON.stringify(result, null, 2));
    } catch (e) { console.error(`Pipeline failed: ${e.message}`); process.exitCode = 1; }
  }
} else if (cmd === 'run' || cmd === 'configure') {
  await agentCommand(cmd);
} else if (cmd === 'mcp-config') {
  const s = mcpSnippets();
  console.log(`Hermes Agent:\n${s.hermesYaml}\n\nClaude Code:\n  ${s.claudeCode}\n\nOpenClaw (~/.openclaw/openclaw.json; merge under mcp.servers):\n${s.openclaw}\n\nJSON (Claude Desktop, Cursor, etc.):\n${s.json}`);
} else {
  console.log('usage: infinitykeys <gateway|run <tool> [-- args]|run -- <command>|configure <tool> [--remove]|pipeline <preview|run> <request.json>|fusion <preview|run> <request.json>|speech <input.txt> <new-output.wav>|transcribe <input.wav|input.mp3|input.aiff>|image-text <input.png|input.jpg>|image-labels <input.png|input.jpg>|image-caption <input.png|input.jpg> --model <tag>|video-text <input.avi|input.mp4|input.mov> [--plain]|prompt-budget|hosted-preview <model> <model> [model]|hosted-catalog [nous|openrouter]|network-doctor|migration-status|check|health|usage [today|month|all]|scan [paths…] [--git]|reminders [days]|monitor|mcp-config|precommit|profiles|list|register [file]|add --name --provider [--notes]|delete <id or name>|export [file]|env <file>>   [--profile <id or name>]');
}


/** run <tool> / configure <tool>: point a coding agent at the gateway with a limited, revocable agent key. */
async function agentCommand(which) {
  const { TOOLS, toolId, launchPlan, launchEnv, sanitizedEnv, describePlan, configChange, applyConfigChange, applyHermesSteps, geminiSignIn, spawnSpec } = await import('../core/agent-setup.js');
  const { maskKey } = await import('../core/agents.js');
  const rest = process.argv.slice(3);
  const dd = rest.indexOf('--');
  const own = dd >= 0 ? rest.slice(0, dd) : rest; const extra = dd >= 0 ? rest.slice(dd + 1) : [];
  const opt = (f) => { const i = own.indexOf(f); return i >= 0 ? own[i + 1] || '' : ''; };
  const name = own.find((a, i) => !a.startsWith('-') && !['--model', '--local-model'].includes(own[i - 1]));
  const tool = name ? toolId(name) : null;
  const list = Object.entries(TOOLS).filter(([, t]) => which === 'run' || t.configure).map(([id]) => id).join(', ');
  const st = vault.getSettings();
  const baseUrl = `http://127.0.0.1:${st.gatewayPort}`;
  const model = opt('--model') || 'auto';
  let localDshEndpoint;
  if (own.includes('--local-model')) {
    try {
      if (which !== 'run' || tool !== 'dsh' || own.includes('--model') || own.filter(a => a === '--local-model').length !== 1)
        throw new Error('--local-model applies only to infinitykeys run dsh, and cannot be combined with --model.');
      const { localDshPath } = await import('../core/local-dsh.js');
      localDshEndpoint = baseUrl + localDshPath(opt('--local-model'));
      if (!own.includes('--print')) {
        const { inspectLocalModel } = await import('../core/local-models.js');
        const found = await inspectLocalModel(opt('--local-model'));
        if (!found.tools) throw new Error('Choose an installed Ollama model that advertises tool support for DSH.');
      }
    } catch (e) { console.error(e.message); process.exitCode = 1; return; }
  }
  if (name && !tool) { console.error(`Unknown tool "${name}". Known: ${list}${which === 'run' ? '. For any other program: infinitykeys run -- <command> [args]' : ''}`); process.exitCode = 1; return; }
  if (which === 'configure') {
    if (!tool) { console.error(`usage: infinitykeys configure <${list}> [--model <model>] [--default] [--remove] [--print]`); process.exitCode = 1; return; }
    const removing = own.includes('--remove');
    const needKey = tool !== 'gemini' && !removing;
    const key = needKey ? vault.ensureAgentKey(`agent:${tool}`).key : '';
    const masked = key ? maskKey(key) : '';
    const hide = (s) => key ? String(s).split(key).join(masked) : String(s);
    try {
      const change = configChange(tool, { baseUrl, key, model, remove: removing, setDefault: own.includes('--default') });
      if (change.steps) {   // Hermes: its own `hermes config` commands
        if (own.includes('--print')) { console.log(change.steps.length ? change.steps.map(a => `hermes ${a.map(hide).join(' ')}`).join('\n') : 'Nothing to change.'); return; }
        const { spawnSync } = await import('node:child_process');
        const run = (args) => {
          let spec; try { spec = spawnSpec('hermes', args); } catch (e) { return { error: e }; }
          return spawnSync(spec.command, spec.args, { encoding: 'utf8', env: sanitizedEnv(), ...spec.options });
        };
        let r;
        try { r = applyHermesSteps(change, { gitWorkTreeOf, run }); }
        catch (e) { for (const t of e.output || []) console.log(hide(t)); throw e; }
        if (r.unchanged) { console.log(`Nothing to change in ${r.file}.`); return; }
        for (const t of r.output) console.log(hide(t));
        if (r.backup) console.log(`(config.yaml before the change: ${r.backup})`);
        console.log(`Use: ${change.use}`);
        return;
      }
      if (own.includes('--print')) {
        if (change.preview != null) { console.log(`# ${change.file}\n${hide(change.preview)}`); return; }
        console.log(change.content == null ? `${change.file} would be ${change.content === null ? 'deleted' : 'left as it is'}.` : `# ${change.file}\nOnly InfinityKeys-managed fields are shown.`);
        return;
      }
      const r = applyConfigChange(change, { gitWorkTreeOf, writePrivate });
      if (r.unchanged) { console.log(`Nothing to change in ${r.file}.${own.includes('--remove') && change.use ? ` ${change.use}` : ''}`); return; }
      console.log(`${r.removed ? 'Deleted' : 'Wrote'} ${r.file}${r.backup ? `  (old file backed up to ${r.backup})` : ''}`);
      console.log(`Use: ${change.use}`);
    } catch (e) { console.error(e.message); process.exitCode = 1; }
    return;
  }
  if (!tool && !extra.length) {
    console.error(`usage: infinitykeys run <${list}> [--model <model>] [--print] [-- <tool arguments>]\n       infinitykeys run [--print] -- <any command> [args]   (sets the usual OpenAI and Anthropic variables)`);
    process.exitCode = 1; return;
  }
  const makePlan = (key) => {
    const plan = launchPlan(tool || 'other', { baseUrl, key, model, args: extra });
    if (localDshEndpoint) {
      plan.env.set.DEEPSEEK_BASE_URL = localDshEndpoint;
      plan.env.set.DSH_TELEMETRY_DISABLED = '1';
      plan.note = `Pinned to installed local Ollama model ${opt('--local-model')}. No provider fallback. DSH tools still follow your DSH permissions.`;
    }
    return plan;
  };
  if (own.includes('--print')) {
    const launched = vault.ensureAgentKey(tool ? `agent:${tool}` : 'agent:cli');
    const key = launched.key, masked = maskKey(key);
    console.log(describePlan(makePlan(key), key, masked)); return;
  }
  const notReady = tool === 'gemini' ? geminiSignIn() : null;
  if (notReady) { console.error(`InfinityKeys: ${notReady}`); process.exitCode = 1; return; }
  try { await assertLocalGateway(baseUrl, st.universalKey); }
  catch {
    console.error(`The InfinityKeys gateway isn't answering on ${baseUrl}. Open the InfinityKeys app, or run "infinitykeys gateway" in another terminal.`);
    process.exitCode = 1; return;
  }
  const launched = vault.ensureAgentKey(tool ? `agent:${tool}` : 'agent:cli');
  const key = launched.key; const masked = maskKey(key);
  const plan = makePlan(key);
  const label = tool ? TOOLS[tool].name : plan.bin;
  console.error(`InfinityKeys: starting ${label} through ${baseUrl} ${tool === 'dsh' ? '(model chosen by DSH)' : `(model ${model})`}.${plan.note ? ` ${plan.note}` : ''}`);
  const { spawn } = await import('node:child_process');
  const env = launchEnv(plan);
  let spec; try { spec = spawnSpec(plan.bin, plan.args, { env }); }
  catch (e) {
    console.error(`${label} isn't installed, or "${plan.bin}" isn't on your PATH.`);
    process.exitCode = 127; return;
  }
  const child = spawn(spec.command, spec.args, { stdio: 'inherit', env, ...spec.options });
  const ignore = () => {};   // Ctrl-C belongs to the tool; this process waits for it to exit
  process.on('SIGINT', ignore);
  await new Promise((resolve) => {
    child.on('error', (e) => {
      console.error(e.code === 'ENOENT' ? `${label} isn't installed, or "${plan.bin}" isn't on your PATH.` : `Couldn't start ${label}: ${e.message}`);
      process.exitCode = 127; resolve();
    });
    child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); resolve(); });
  });
  process.off('SIGINT', ignore);
}
