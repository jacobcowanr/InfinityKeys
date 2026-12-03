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
    .map(r => (typeof r === 'string' ? { path: r } : { path: String(r.path), ...(r.dotfilesOnly ? { dotfilesOnly: true } : {}) }));
  const out = [{ path: path.join(home, 'Projects') }, ...added];
  const ic = ICLOUD_OBSIDIAN(home);
  if (opts.includeICloud && exists(ic)) out.push({ path: ic });
  const seen = new Set();
  return out.filter(r => { const k = `${r.path}|${!!r.dotfilesOnly}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

function normRoots(roots) {
  return (roots?.length ? roots : defaultRoots()).map(r => (typeof r === 'string' ? { path: r.replace(/^~(?=$|[\\/])/, os.homedir()) } : r))
    .filter(r => r?.path).map(r => ({ ...r, path: path.resolve(r.path) }));
}

/** Files to scan under one root. dotfilesOnly: only top-level dotfiles and .env* files in that folder. */
async function listFiles(root, { maxFiles, repos, exclude }) {
  const out = [];
  const walk = async (dir, depth) => {
    if (out.length >= maxFiles || depth > 25) return;
    let ents; try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= maxFiles) return;
      const p = path.join(dir, e.name);
      if (exclude.some(x => p === x || p.startsWith(x + path.sep))) continue;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        if (e.name === '.git') { repos.add(dir); continue; }
        if (root.dotfilesOnly || SKIP_DIRS.has(e.name)) continue;
        await walk(p, depth + 1);
      } else if (e.isFile()) {
        if (root.dotfilesOnly && !e.name.startsWith('.')) continue;
        if (SKIP_EXT.test(e.name) || e.name === '.DS_Store' || /^\._/.test(e.name)) continue;
        out.push(p);
      }
    }
  };
  let st; try { st = await fs.promises.stat(root.path); } catch { return out; }
  if (st.isFile()) out.push(root.path); else await walk(root.path, 0);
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
    execFile('git', ['-C', repo, 'log', '--all', '-p', '--no-color', '--no-ext-diff', '-U0', `--max-count=${maxCommits}`, '--format=commit %H'],
      { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 }, (err, stdout) => resolve(err && !stdout ? '' : String(stdout || '')));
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
  const rootsN = normRoots(roots);
  const excl = [ikHome(), ...exclude].map(p => path.resolve(p));
  const repos = new Set();
  const files = [];
  for (const r of rootsN) files.push(...await listFiles(r, { maxFiles: maxFiles - files.length, repos, exclude: excl }));
  const findings = []; let scanned = 0; let skipped = 0;
  for (const f of [...new Set(files)]) {
    let st; try { st = await fs.promises.stat(f); } catch { skipped++; continue; }
    if (st.size > MAX_FILE_BYTES || st.size === 0) { skipped++; continue; }
    let text; try { text = await fs.promises.readFile(f, 'utf8'); } catch { skipped++; continue; }
    scanned++;
    findings.push(...findingsFromText(text, f, vaultHashes));
  }
  let commitsScanned = 0;
  if (includeGitHistory) {
    for (const repo of repos) {
      const added = parseGitPatch(await gitLog(repo, maxCommits));
      commitsScanned += new Set(added.map(a => a.commit)).size;
      for (const a of added) findings.push(...findingsFromText(a.text, path.join(repo, a.file), vaultHashes, { line: `commit ${a.commit}`, inGitHistory: true, commit: a.commit }));
    }
  }
  // De-duplicate: same value in the same file and line.
  const uniq = new Map();
  for (const f of findings) { const k = `${f.hash}|${f.file}|${f.line}`; if (!uniq.has(k)) uniq.set(k, f); }
  const list = [...uniq.values()].map((f, i) => ({ id: i + 1, ...f }));
  return { findings: list, stats: { roots: rootsN.map(r => r.path), filesScanned: scanned, filesSkipped: skipped, repos: repos.size, commitsScanned,
    findings: list.length, inVault: list.filter(f => f.vaultKey).length, durationMs: Date.now() - t0 } };
}

/** What may leave the scanning process: no raw value, no hash. */
export const publicFinding = ({ value, hash, ...rest }) => ({ ...rest, masked: maskSecret(value) });
