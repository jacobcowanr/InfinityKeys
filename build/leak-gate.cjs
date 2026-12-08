// Packaging leak gate: scans the packaged app and fails the build if anything
// secret-like would ship. Anyone with the installer can read every file in the
// bundle, so the only defence is keeping secrets out of it.
// Called from pack-native.cjs (electron-builder afterPack) and from the CLI:
//   node build/leak-gate.cjs <Resources dir or .app>
// Read-only. Matched values are masked in every message.
const fs = require('node:fs');
const path = require('node:path');

const MAX_TEXT_BYTES = 8 * 1024 * 1024;

// File names that must never ship, anywhere in the bundle (case-insensitive).
const NAME_RULES = [
  { id: 'env-file', re: /(^|\.)env($|\.)/i, why: '.env-style file' },
  { id: 'backup-copy', re: /\.(bak|backup|old|orig|swp|tmp)$|~$/i, why: 'backup or editor copy' },
  { id: 'database', re: /\.(sqlite3?|db|db-journal|db-wal|sqlite-wal|sqlite-shm)$/i, why: 'database file' },
  { id: 'private-key-file', re: /^id_(rsa|dsa|ecdsa|ed25519)(\.|$)|\.(pem|p12|pfx|key|keystore|jks|ppk)$/i, why: 'key or certificate file' },
  { id: 'ik-user-data', re: /^(vault\.(enc|lock)|master\.key|gateway-log\.jsonl|audit\.jsonl|providers-cache\.json|reminders-state\.json|cache-stats\.json)$|\.(ikbackup|ikexport)$/i, why: 'InfinityKeys user data or export' },
  { id: 'credentials-file', re: /^(credentials(\.json)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|secrets?\.(json|ya?ml|toml|txt))$/i, why: 'credentials file' },
];
// Directory names that must never ship (case-insensitive).
const DIR_RULES = [
  { id: 'backup-dir', re: /^(backups?|\.infinitykeys|\.git|\.aws|\.ssh)$/i, why: 'backup, data or credentials folder' },
];
// First-party files only (outside node_modules): third-party packages ship
// source maps legitimately, ours must not.
const FIRST_PARTY_NAME_RULES = [
  { id: 'source-map', re: /\.map$/i, why: 'source map' },
];

// Key formats, checked in every text file. Third-party code is included.
const KEY_RULES = [
  { id: 'openai-style-key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{12,}\b/g },
  { id: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { id: 'slack-token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{30,}/g },
  { id: 'infinitykeys-key', re: /\bik-[A-Za-z0-9_-]{30,}/g },
  // A PEM header followed by key material; a bare header string in parser code is fine.
  { id: 'private-key-block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40,}/g },
];
// A secret-named setting given a literal value, e.g. FOO_API_KEY=abc or
// serviceToken: "abc". First-party files only: third-party code is full of
// harmless examples of this shape.
const ASSIGN_RE = /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|passw(?:or)?d|private[_-]?key|access[_-]?key|credential)[A-Za-z0-9_]*)\b["']?\s*[:=]\s*["'`]?([^\s"'`,;)}]{12,})/gi;
// Not literal secrets: regex literals, variable/property references, calls,
// template or env lookups, and truncated examples like "sk-ant-oat01-...".
const PLACEHOLDER_RE = /^(?:\/|\$\{|process\.env|env\.|<|your[_-]|example|placeholder|xxx+|\*+$|changeme|redacted|null$|undefined$|true$|false$)|^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$|^[A-Za-z_$][\w$]*\(|\.\.\.|…/i;

function loadAllow(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).allow || []; } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}
const allowed = (allow, rel, rule) => allow.some(a => a.rule === rule && a.path === rel && typeof a.reason === 'string' && a.reason.trim());

function isText(buf) { return !buf.subarray(0, 8000).includes(0); }

/** Scan a packaged Resources (or app) directory. Returns { findings, filesScanned }. */
function scanBundle(root, { allowFile = path.join(__dirname, 'leak-gate-allow.json') } = {}) {
  const allow = loadAllow(allowFile);
  const findings = [];
  let filesScanned = 0, skippedBinary = 0, skippedOversize = 0;
  const add = (rel, rule, detail) => { if (!allowed(allow, rel, rule)) findings.push({ file: rel, rule, detail }); };
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      const thirdParty = rel.split('/').includes('node_modules');
      if (e.isSymbolicLink()) { add(rel, 'symlink', 'unscanned link in shipped Resources'); continue; }
      if (e.isDirectory()) {
        for (const r of DIR_RULES) if (r.re.test(e.name)) add(rel + '/', r.id, r.why);
        walk(abs);
        continue;
      }
      if (!e.isFile()) continue;
      for (const r of NAME_RULES) if (r.re.test(e.name)) add(rel, r.id, r.why);
      if (!thirdParty) for (const r of FIRST_PARTY_NAME_RULES) if (r.re.test(e.name)) add(rel, r.id, r.why);
      const st = fs.statSync(abs);
      if (st.size === 0) continue;
      if (st.size > MAX_TEXT_BYTES) { skippedOversize++; continue; }
      const buf = fs.readFileSync(abs);
      if (!isText(buf)) { skippedBinary++; continue; }
      filesScanned++;
      const text = buf.toString('utf8');
      const lineOf = (i) => text.slice(0, i).split('\n').length;
      for (const r of KEY_RULES) for (const m of text.matchAll(r.re)) add(rel, r.id, `line ${lineOf(m.index)}`);
      if (!thirdParty) {
        for (const m of text.matchAll(ASSIGN_RE)) {
          const value = m[2];
          if (PLACEHOLDER_RE.test(value) || !/[0-9]/.test(value) && !/-/.test(value)) continue;
          add(rel, 'secret-assignment', `line ${lineOf(m.index)}`);
        }
      }
    }
  };
  walk(root);
  return { findings, filesScanned, skippedBinary, skippedOversize };
}

function report(findings) {
  return findings.map(f => `  ${f.rule.padEnd(18)} ${f.file}${f.detail ? `  (${f.detail})` : ''}`).join('\n');
}

/** Throws if the bundle would leak. Used by the afterPack hook. */
function assertNoLeaks(root, opts) {
  const { findings, ...coverage } = scanBundle(root, opts);
  if (findings.length) {
    throw new Error(`Leak gate: ${findings.length} secret-like item(s) in the packaged app. Release check failed.\n${report(findings)}\n` +
      'Remove them, or add a reviewed entry to build/leak-gate-allow.json if one is a false alarm.');
  }
  return coverage;
}

/** The Resources directory electron-builder produced for this platform. */
function resourcesDir(context) {
  if (context.electronPlatformName === 'darwin' || context.electronPlatformName === 'mas')
    return path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app', 'Contents', 'Resources');
  return path.join(context.appOutDir, 'resources');
}

module.exports = { scanBundle, assertNoLeaks, resourcesDir };

if (require.main === module) {
  let target = process.argv[2];
  if (!target) { console.error('usage: node build/leak-gate.cjs <Resources dir or .app>'); process.exit(2); }
  if (target.endsWith('.app')) target = path.join(target, 'Contents', 'Resources');
  const { findings, filesScanned, skippedBinary, skippedOversize } = scanBundle(path.resolve(target));
  if (findings.length) { console.error(`Leak gate FAILED: ${findings.length} item(s), ${filesScanned} text files scanned\n${report(findings)}`); process.exit(1); }
  console.log(`Leak gate passed: ${filesScanned} text files scanned, nothing secret-like; skipped content: ${skippedBinary} binary, ${skippedOversize} oversized.`);
}
