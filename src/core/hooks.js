// Git pre-commit hook: blocks a commit when the staged changes contain an API key.
// Uses the same detector as the importer / leak scanner. Never edits the repo besides the hook file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { extractFromText } from './importer.js';
import { maskSecret } from './vault.js';

export const HOOK_MARK = '# installed by InfinityKeys';
const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, encoding: opts.buffer ? undefined : 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

const MAX_FILE = 1024 * 1024;
/** A file's text, or null when it isn't text. UTF-16 (common on Windows) is known by its first two bytes. */
function textOf(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  return buf.includes(0) ? null : buf.toString('utf8');
}

/**
 * Scan the staged versions of added/changed files. Only confident hits count (known key formats or keys in the vault).
 * onSkip(name): a text file that is too large to check.
 */
export function scanStaged(repo, { vaultHashes = new Set(), onSkip = () => {} } = {}) {
  const names = git(repo, ['diff', '--cached', '--name-only', '--diff-filter=ACMRT', '-z']).split('\0').filter(Boolean);
  const findings = [];
  for (const name of names) {
    if (/\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|lock|woff2?|ttf|mp4|mov)$/i.test(name)) continue;
    let buf; try { buf = git(repo, ['show', `:${name}`], { buffer: true }); } catch { throw new Error('A staged file could not be read, so the commit was refused.'); }
    const text = textOf(buf);
    if (text === null) continue;
    if (buf.length > MAX_FILE) { onSkip(name); continue; }
    for (const c of extractFromText(text, name)) {
      const inVault = vaultHashes.has(crypto.createHash('sha256').update(c.value).digest('hex'));
      if (c.placeholder || (c.confidence !== 'high' && !inVault)) continue;
      findings.push({ file: name, line: c.source.line, provider: c.provider, masked: maskSecret(c.value), inVault });
    }
  }
  return findings;
}

/** One POSIX shell word, safe for arbitrary path text (including $, backticks, quotes and newlines). */
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** Split the caller's nodeCmd into an optional safe ENV=value prefix and the program path. */
function nodeCommand(value) {
  let s = String(value || '').trim(), env = '';
  const m = /^([A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:-]*)\s+([\s\S]+)$/.exec(s);
  if (m) { env = `${m[1]} `; s = m[2].trim(); }
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) s = s.slice(1, -1);
  return { env, program: s };
}

export function hookScript({ nodeCmd, cliPath, file }) {
  const { env, program } = nodeCommand(nodeCmd);
  return `#!/bin/sh\n${HOOK_MARK}\n# Blocks commits that contain API keys. Bypass once with: git commit --no-verify
if [ ! -e ${shq(cliPath)} ]; then
  printf '%s\\n' ${shq('InfinityKeys was moved or removed, so this commit was not checked for API keys, and was stopped.')} >&2
  printf '%s\\n' ${shq(`Install the check again from the InfinityKeys app, or delete this file: ${file}`)} >&2
  printf '%s\\n' ${shq('To commit once without the check: git commit --no-verify')} >&2
  exit 1
fi
${env}${shq(program)} ${shq(cliPath)} precommit || exit 1
`;
}

/** Install pre-commit where git looks for this repository's hooks. Refuses to overwrite a hook InfinityKeys didn't write. */
export function installHook(repo, { nodeCmd, cliPath, appImage = process.env.APPIMAGE }) {
  // An AppImage is unpacked into another temporary folder at each start, so git would not find the check again.
  if (appImage) throw new Error('The AppImage version can\'t install this check, because git can\'t find it again after a restart. Install the .deb version of InfinityKeys to use it.');
  let hooksDir;   // git says where: a linked worktree uses the main repository's hooks, and core.hooksPath may start with ~
  try { hooksDir = path.resolve(repo, git(repo, ['rev-parse', '--git-path', 'hooks']).trim()); } catch { throw new Error('That folder is not a git repository'); }
  const file = path.join(hooksDir, 'pre-commit');
  if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(HOOK_MARK)) {
    throw new Error(`${file} already exists and wasn't written by InfinityKeys. Add this line to it instead: ${nodeCmd} "${cliPath}" precommit || exit 1`);
  }
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(file, hookScript({ nodeCmd, cliPath, file }), { mode: 0o755 });
  return file;
}
