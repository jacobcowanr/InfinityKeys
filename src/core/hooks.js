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

/** Scan the staged versions of added/changed files. Only confident hits count (known key formats or keys in the vault). */
export function scanStaged(repo, { vaultHashes = new Set() } = {}) {
  const names = git(repo, ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).split('\0').filter(Boolean);
  const findings = [];
  for (const name of names) {
    if (/\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|lock|woff2?|ttf|mp4|mov)$/i.test(name)) continue;
    let buf; try { buf = git(repo, ['show', `:${name}`], { buffer: true }); } catch { continue; }
    if (buf.length > 1024 * 1024 || buf.includes(0)) continue;
    for (const c of extractFromText(buf.toString('utf8'), name)) {
      const inVault = vaultHashes.has(crypto.createHash('sha256').update(c.value).digest('hex'));
      if (c.placeholder || (c.confidence !== 'high' && !inVault)) continue;
      findings.push({ file: name, line: c.source.line, provider: c.provider, masked: maskSecret(c.value), inVault });
    }
  }
  return findings;
}

export function hookScript({ nodeCmd, cliPath }) {
  return `#!/bin/sh\n${HOOK_MARK}\n# Blocks commits that contain API keys. Bypass once with: git commit --no-verify\n${nodeCmd} "${cliPath}" precommit || exit 1\n`;
}

/** Install into <repo>/.git/hooks/pre-commit. Refuses to overwrite a hook InfinityKeys didn't write. */
export function installHook(repo, { nodeCmd, cliPath }) {
  let gitDir;
  try { gitDir = git(repo, ['rev-parse', '--absolute-git-dir']).trim(); } catch { throw new Error('That folder is not a git repository'); }
  let hooksDir = path.join(gitDir, 'hooks');
  try { const custom = git(repo, ['config', '--get', 'core.hooksPath']).trim(); if (custom) hooksDir = path.resolve(repo, custom); } catch {}
  const file = path.join(hooksDir, 'pre-commit');
  if (fs.existsSync(file) && !fs.readFileSync(file, 'utf8').includes(HOOK_MARK)) {
    throw new Error(`${file} already exists and wasn't written by InfinityKeys. Add this line to it instead: ${nodeCmd} "${cliPath}" precommit || exit 1`);
  }
  fs.mkdirSync(hooksDir, { recursive: true });
  fs.writeFileSync(file, hookScript({ nodeCmd, cliPath }), { mode: 0o755 });
  return file;
}
