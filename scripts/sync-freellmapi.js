#!/usr/bin/env node
// Builds data/providers.json = curated providers (with health checks) + the
// free-tier long tail from a local freellmapi clone (MIT, github.com/tashfeenahmed/freellmapi).
// scripts/curated-providers.json is the source of truth: edit it, not data/providers.json. Community entries listed
// there (source: 'freellmapi') carry addresses checked by hand and win over the clone's bare entries.
// Usage: node scripts/sync-freellmapi.js [path-to-freellmapi]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const curated = JSON.parse(fs.readFileSync(path.join(root, 'scripts/curated-providers.json'), 'utf8'));
const src = process.argv[2] || path.join(os.homedir(), 'Projects/freellmapi');
const sharedFile = path.join(src, 'client/src/components/keys/shared.tsx');

const extra = [];
if (fs.existsSync(sharedFile)) {
  const text = fs.readFileSync(sharedFile, 'utf8');
  const re = /\{\s*value:\s*'([^']+)',\s*label:\s*'([^']+)',\s*url:\s*'([^']+)'([^}]*)\}/g;
  const have = new Set(curated.map(p => p.id));
  for (const m of text.matchAll(re)) {
    const [, id, label, url, rest] = m;
    if (have.has(id) || /hidden:\s*true/.test(rest)) continue;
    const paren = label.match(/\(([^)]+)\)\s*$/);
    extra.push({
      id, name: label.replace(/\s*\([^)]*\)\s*$/, ''), category: 'llm', free: true,
      freeTier: paren ? paren[1] : 'Free tier', keyless: /keyless:\s*true/.test(rest),
      signupUrl: url, docsUrl: url, keyPrefixes: [], source: 'freellmapi'
    });
    have.add(id);
  }
} else {
  // No clone: keep the community entries already shipped, so a sync never silently drops providers.
  const have = new Set(curated.map(p => p.id));
  let shipped = [];
  try { shipped = JSON.parse(fs.readFileSync(path.join(root, 'data/providers.json'), 'utf8')).providers || []; } catch {}
  for (const p of shipped) if (p.source === 'freellmapi' && !have.has(p.id)) { extra.push(p); have.add(p.id); }
  console.warn(`freellmapi not found at ${src}; kept ${extra.length} community providers from data/providers.json`);
}

const out = {
  version: new Date().toISOString().slice(0, 10),
  note: 'Free tiers change often. Verify terms on each provider site before relying on them.',
  providers: [...curated, ...extra]
};
fs.writeFileSync(path.join(root, 'data/providers.json'), JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${out.providers.length} providers (${curated.length} curated, ${extra.length} from freellmapi)`);
