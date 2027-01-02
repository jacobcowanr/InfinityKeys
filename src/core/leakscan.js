// Leak scanner: looks through folders (and optionally git history) for API keys.
// It finds known key formats and any value whose SHA-256 matches a key stored in
// the vault. It only reads files; it never edits, moves or deletes anything.
// Results are masked; raw values stay inside the calling process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { extractFromText } from './importer.js';
import { maskSecret } from './vault.js';
import { baseHome as ikHome } from './paths.js';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache', '.venv', 'venv', '__pycache__',
  'coverage', 'target', 'vendor', 'Pods', 'DerivedData', '.Trash', '.npm', '.pnpm-store', '.yarn', 'bower_components', '.gradle', '.idea',
  'Library', '.obsidian', '.terraform', '.svelte-kit', '.parcel-cache']);
const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|icns|bmp|tiff?|heic|svg|pdf|zip|gz|tgz|bz2|xz|7z|rar|dmg|pkg|iso|mp[34]|mov|m4a|wav|flac|ogg|webm|woff2?|ttf|otf|eot|exe|dll|so|dylib|node|wasm|class|jar|pyc|o|a|db|sqlite3?|lock|map|min\.js|psd|sketch|fig|key|numbers|pages|docx?|xlsx?|pptx?)$/i;
const MAX_FILE_BYTES = 1024 * 1024;
const TOKEN_RE = /[A-Za-z0-9_\-.:+/=~]{16,}/g;

const sha = (v) => crypto.createHash('sha256').update(v).digest('hex');

/** Obsidian's iCloud vault folder (generic; only offered when it exists and you opted in). */
export const ICLOUD_OBSIDIAN = (h = os.homedir()) => path.join(h, 'Library', 'Mobile Documents', 'iCloud~md~obsidian', 'Documents');

/**
 * Default folders: ~/Projects plus folders you added in the Leak Scan tab (settings.leakScan.folders).
 * Obsidian's iCloud folder is added only if it exists and settings.leakScan.includeICloud is on.
 * Home-folder dotfiles are never scanned by default; add "~ (dotfiles only)" yourself if you want that.
 */
export function defaultRoots(opts = {}, { home = os.homedir(), exists = (p) => fs.existsSync(p) } = {}) {
  const added = (Array.isArray(opts.folders) ? opts.folders : []).filter(r => r && (typeof r === 'string' || r.path))
    .map(r => (typeof r === 'string' ? { path: r } : { path: String(r.path), ...(r.dotfilesOnly ? { dotfilesOnly: true } : {}) }))
    .filter(r => path.resolve(r.path) !== ICLOUD_OBSIDIAN(home));   // only the checkbox adds it; an earlier build also saved it here
  const out = [{ path: path.join(home, 'Projects') }, ...added];
  const ic = ICLOUD_OBSIDIAN(home);
  if (opts.includeICloud && exists(ic)) out.push({ path: ic });
  const seen = new Set();
  return out.filter(r => { const k = `${r.path}|${!!r.dotfilesOnly}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const NO_FOLDERS = 'Choose at least one folder to scan';

/** Strings and objects alike: expand a leading ~, resolve, drop blanks and repeats. */
function cleanRoots(roots, home = os.homedir()) {
  const seen = new Set(); const out = [];
  for (const r of Array.isArray(roots) ? roots : []) {
    const raw = String((typeof r === 'string' ? r : r?.path) ?? '').trim();
    if (!raw) continue;
    const p = path.resolve(raw.replace(/^~(?=$|[\\/])/, () => home));
    const dot = !!r?.dotfilesOnly;
    if (!seen.has(`${p}|${dot}`)) { seen.add(`${p}|${dot}`); out.push({ path: p, ...(dot ? { dotfilesOnly: true } : {}) }); }
  }
  return out;
}

/** The folder list shown for editing. The iCloud folder is left out: only its checkbox adds it. */
export function editableRoots(saved, { home = os.homedir() } = {}) {
  return cleanRoots(defaultRoots({ folders: saved?.folders }, { home }), home);
}

/**
 * What one scan from the app covers, and what to remember for next time.
 * roots left out means the defaults; an empty list is the user's own empty choice.
 */
export function scanScope({ roots, includeICloud } = {}, saved, { home = os.homedir(), exists = (p) => fs.existsSync(p) } = {}) {
  const chosen = roots === undefined ? editableRoots(saved, { home }) : cleanRoots(roots, home);
  const ic = ICLOUD_OBSIDIAN(home);
  const effective = includeICloud && exists(ic) ? cleanRoots([...chosen, ic], home) : chosen;
  if (!effective.length) throw new Error(NO_FOLDERS);
  const projects = path.join(home, 'Projects');
  const folders = chosen.filter(r => r.path !== projects && r.path !== ic && r.path.length <= 1000).slice(0, 50);
  return { roots: effective, save: { folders, includeICloud: !!includeICloud } };
}

/** Files to scan under one root. dotfilesOnly: only top-level dotfiles and .env* files in that folder. */
async function listFiles(root, { maxFiles, repos, exclude, cover }) {
  const out = [];
  const walk = async (dir, depth) => {
    if (depth > 25) { cover.truncated = true; return; }
    let ents; try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { cover.unreadable.push({ path: dir, reason: e.code || 'error' }); return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (exclude.some(x => p === x || p.startsWith(x + path.sep))) continue;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (e.name === '.git') { if (!root.dotfilesOnly) repos.add(dir); continue; }
        if (root.dotfilesOnly || SKIP_DIRS.has(e.name)) continue;
        await walk(p, depth + 1);
      } else if (e.isFile()) {
        if (root.dotfilesOnly && !e.name.startsWith('.')) continue;
        if (SKIP_EXT.test(e.name) || e.name === '.DS_Store' || /^\._/.test(e.name)) continue;
        if (out.length >= maxFiles) { cover.truncated = true; return; }
        out.push(p);
      }
    }
  };
  let st; try { st = await fs.promises.stat(root.path); } catch (e) { cover.unreadable.push({ path: root.path, reason: e.code || 'error' }); return out; }
  if (!st.isFile()) await walk(root.path, 0);
  else if (maxFiles > 0) out.push(root.path);
  else cover.truncated = true;
  return out;
}

function findingsFromText(text, displayFile, vaultHashes, extra = {}) {
  const found = [];
  if (!text || text.includes('\u0000')) return found;
  const seen = new Set();
  for (const c of extractFromText(text, displayFile)) {
    if (c.placeholder) continue;
    const h = sha(c.value);
    seen.add(h);
    found.push({ value: c.value, hash: h, file: displayFile, line: c.source.line, provider: c.provider, confidence: c.confidence,
      kind: vaultHashes.has(h) ? 'vault-match' : 'pattern', vaultKey: vaultHashes.get(h) || null, ...extra });
  }
  // Values that match a stored key but don't look like a known format.
  if (vaultHashes.size) {
    const lines = text.split(/\r?\n/);
    lines.forEach((ln, i) => {
      for (const m of ln.matchAll(TOKEN_RE)) {
        const t = m[0].replace(/^["'`]+|["'`,;]+$/g, '');
        for (const v of new Set([m[0], t, ...t.split(/[=:]/).filter(x => x.length >= 8)])) {
          const h = sha(v);
          if (vaultHashes.has(h) && !seen.has(h)) {
            seen.add(h);
            found.push({ value: v, hash: h, file: displayFile, line: extra.line ?? i + 1, provider: null, confidence: 'exact', kind: 'vault-match', vaultKey: vaultHashes.get(h), ...extra });
          }
        }
      }
    });
  }
  return found;
}

function gitLog(repo, maxCommits) {
  return new Promise(resolve => {
    execFile('git', ['-C', repo, 'log', '--all', '-p', '--no-color', '--no-ext-diff', '--no-textconv', '-U0', `--max-count=${maxCommits}`, '--format=commit %H'],
      { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (err, stdout) => resolve({ patch: String(stdout || ''),
        failure: !err ? null : err.killed ? 'timed out' : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'history too large' : err.code === 'ENOENT' ? 'git not found' : 'git failed' }));
  });
}

/** Added lines in git history, as { commit, file, text }. */
export function parseGitPatch(patch) {
  const out = []; let commit = ''; let file = '';
  for (const ln of patch.split('\n')) {
    if (ln.startsWith('commit ')) commit = ln.slice(7, 19);
    else if (ln.startsWith('+++ ')) file = ln.slice(4).replace(/^b\//, '');
    else if (ln.startsWith('+') && !ln.startsWith('+++') && file && file !== '/dev/null') out.push({ commit, file, text: ln.slice(1) });
  }
  return out;
}

/**
 * Scan. Returns { findings: [...with raw value], stats }. Use publicFinding() before showing anything.
 * opts: { roots, includeGitHistory, maxCommits, maxFiles, vault, exclude }
 */
export async function scanForLeaks({ roots, includeGitHistory = false, maxCommits = 300, maxFiles = 50_000, vault, exclude = [] } = {}) {
  const t0 = Date.now();
  const vaultHashes = new Map((vault ? vault.read().keys : []).map(k => [sha(k.secret), k.name]));
  const rootsN = cleanRoots(roots === undefined ? defaultRoots() : roots);
  if (!rootsN.length) throw new Error(NO_FOLDERS);
  const cover = { unreadable: [], truncated: false, gitFailures: [] };
  const excl = [ikHome(), ...exclude].map(p => path.resolve(p));
  const repos = new Set();
  const files = [];
  for (const r of rootsN) files.push(...await listFiles(r, { maxFiles: maxFiles - files.length, repos, exclude: excl, cover }));
  const findings = []; let scanned = 0; let skipped = 0;
  for (const f of [...new Set(files)]) {
    let st; try { st = await fs.promises.stat(f); } catch { skipped++; continue; }
    if (st.size > MAX_FILE_BYTES || st.size === 0) { skipped++; continue; }
    let text; try { text = await fs.promises.readFile(f, 'utf8'); } catch { skipped++; continue; }
    scanned++;
    findings.push(...findingsFromText(text, f, vaultHashes));
    if (findings.length >= 5000) { cover.truncated = true; break; }
  }
  let commitsScanned = 0;
  if (includeGitHistory) {
    for (const repo of repos) {
      const { patch, failure } = await gitLog(repo, maxCommits);
      if (failure) cover.gitFailures.push({ repo, reason: failure });
      const added = parseGitPatch(patch);
      commitsScanned += new Set(added.map(a => a.commit)).size;
      for (const a of added) {
        findings.push(...findingsFromText(a.text, path.join(repo, a.file), vaultHashes, { line: `commit ${a.commit}`, inGitHistory: true, commit: a.commit }));
        if (findings.length >= 5000) { cover.truncated = true; break; }
      }
      if (findings.length >= 5000) break;
    }
  }
  // De-duplicate: same value in the same file and line.
  const uniq = new Map();
  for (const f of findings) { const k = `${f.hash}|${f.file}|${f.line}`; if (!uniq.has(k)) uniq.set(k, f); }
  const list = [...uniq.values()].map((f, i) => ({ id: i + 1, ...f }));
  return { findings: list, stats: { roots: rootsN.map(r => r.path), filesScanned: scanned, filesSkipped: skipped, repos: repos.size, commitsScanned,
    findings: list.length, inVault: list.filter(f => f.vaultKey).length, durationMs: Date.now() - t0,
    unreadable: cover.unreadable.slice(0, 50), unreadableCount: cover.unreadable.length, truncated: cover.truncated, gitFailures: cover.gitFailures.slice(0, 50),
    incomplete: !!(cover.unreadable.length || cover.truncated || cover.gitFailures.length) } };
}

/**
 * Add the chosen findings to the vault and say what happened to each. Marks every copy of a stored value.
 * `added` holds the new keys for the caller's follow-up work; the rest is safe to send to the window.
 */
export function importFindings(vault, findings, ids, { nameFor = (p) => p, canChain = () => false, addToChain = false } = {}) {
  const added = []; const imported = []; const failed = []; const stored = new Map();
  for (const id of new Set(ids || [])) {
    const f = findings.find(x => x.id === id);
    if (!f) { failed.push({ id, error: 'That finding is no longer in this scan' }); continue; }
    if (f.vaultKey) { imported.push({ id, vaultKey: f.vaultKey }); continue; }
    const provider = f.provider || 'custom';
    let k;
    try {
      k = vault.addKey({ name: `${nameFor(provider)} · ${path.basename(f.file)}`, provider, secret: f.value,
        tags: ['imported', 'leak-scan'], notes: `Found by leak scan in ${f.file} (${typeof f.line === 'number' ? `line ${f.line}` : f.line})`,
        destinationConfirmed: false, destinationSource: 'inferred' });
    } catch (e) { failed.push({ id, error: String(e.message).split(f.value).join('[key]').slice(0, 200) }); continue; }
    added.push(k); stored.set(f.hash, k.name);
    imported.push({ id, vaultKey: k.name });
    // The key is stored by now: a chain problem must not report the import as failed.
    if (addToChain && canChain(provider)) {
      try {
        vault.mutate(d => { if (!d.chain.some(c => c.keyId === k.id)) d.chain.push({ keyId: k.id, model: '' }); });
      } catch { /* left out of the chain */ }
    }
  }
  const updated = [];
  for (const f of findings) if (!f.vaultKey && stored.has(f.hash)) { f.vaultKey = stored.get(f.hash); updated.push({ id: f.id, vaultKey: f.vaultKey }); }
  const inVault = findings.filter(f => f.vaultKey).length;
  return { added, imported, failed, updated, counts: { findings: findings.length, inVault, notInVault: findings.length - inVault } };
}

/** What may leave the scanning process: no raw value, no hash. */
export const publicFinding = ({ value, hash, ...rest }) => ({ ...rest, masked: maskSecret(value) });
