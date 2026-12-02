// Every GitHub Action in the workflows is pinned to a full commit SHA, so a moved or hijacked tag can't change what runs
// (the release workflow has write access to the repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows');

test('workflow actions are pinned to a 40-character commit SHA', () => {
  const files = fs.readdirSync(DIR).filter(f => /\.ya?ml$/.test(f));
  assert.ok(files.length >= 2, 'workflows found');
  let n = 0;
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')) {
      const m = line.match(/^\s*(?:-\s*)?uses:\s*(\S+)/);
      if (!m || m[1].startsWith('./')) continue;
      n++;
      assert.match(m[1], /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `${f}: ${m[1]} is not pinned to a commit SHA`);
    }
  }
  assert.ok(n >= 4, 'actions checked');
});
