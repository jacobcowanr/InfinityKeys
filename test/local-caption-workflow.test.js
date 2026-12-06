import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp, rm, symlink, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captionLocalImageFile, InvalidCaptionImage, LocalCaptionBlocked, readLocalCaptionImage } from '../src/core/local-caption-workflow.js';
import { IMAGE_CAPTION_MAX_BYTES } from '../src/core/local-models.js';

const model = 'qwen3-vl:2b';
const sample = await readFile(new URL('./fixtures/screenshot.png', import.meta.url));
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'local-caption-workflow-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const file = join(dir, 'selected.PNG');
  await writeFile(file, sample, { mode: 0o600 });
  return { dir, file };
}

test('caption workflow reads one bounded file and forwards bytes, exact model, and cancellation', async t => {
  const { file } = await fixture(t);
  const signal = new AbortController().signal;
  let gates = 0;
  const result = await captionLocalImageFile(file, { model, signal, ensureActive: () => { gates++; },
    captionImpl: async (raw, opts) => {
      assert.deepEqual(raw, sample);
      assert.deepEqual(opts, { format: 'png', model, signal });
      assert.equal(gates, 2);
      return { caption: 'A screen showing a printed document.', model };
    } });
  assert.equal(gates, 3);
  assert.deepEqual(result, { caption: 'A screen showing a printed document.', model });
});

test('caption file reading rejects URLs, final symlinks, directories, spoofed bytes and oversized files', async t => {
  const { dir, file } = await fixture(t);
  const link = join(dir, 'link.png'), folder = join(dir, 'folder.png'), invalid = join(dir, 'invalid.jpg'), large = join(dir, 'large.png');
  await symlink(file, link);
  await mkdir(folder);
  await writeFile(invalid, sample);
  await writeFile(large, '');
  await truncate(large, IMAGE_CAPTION_MAX_BYTES + 1);
  for (const path of ['https://example.test/image.png', 'file:///tmp/image.png', '//server/image.png',
    link, folder, invalid, large]) await assert.rejects(readLocalCaptionImage(path), InvalidCaptionImage);
});

test('caption guard blocks supplied secrets even when secret guard is disabled and honors PII redaction', async t => {
  const { file } = await fixture(t);
  const secret = 'sensitive-synthetic-secret-for-tests';
  const captionImpl = async () => ({ model, caption: `Screenshot with ${secret}.` });
  await assert.rejects(captionLocalImageFile(file, { model, guardrails: { secrets: 'off' }, secrets: [{ value: secret }],
    captionImpl }), error => error instanceof LocalCaptionBlocked && !error.message.includes(secret));
  const safe = await captionLocalImageFile(file, { model, guardrails: { pii: 'redact' },
    captionImpl: async () => ({ model, caption: 'Contact example@example.com.' }) });
  assert.equal(safe.caption, 'Contact [REDACTED email].');
});

test('caption workflow discards profile-switched, wrong-model and aborted caption output', async t => {
  const { file } = await fixture(t);
  let locked = false;
  await assert.rejects(captionLocalImageFile(file, { model, ensureActive: () => { if (locked) throw new Error('Locked'); },
    captionImpl: async () => { locked = true; return { model, caption: 'A document.' }; } }), /Locked/);
  await assert.rejects(captionLocalImageFile(file, { model,
    captionImpl: async () => ({ model: 'alternate:model', caption: 'A document.' }) }), InvalidCaptionImage);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(captionLocalImageFile(file, { model, signal: controller.signal,
    captionImpl: () => assert.fail('aborted inference') }), { name: 'AbortError' });
});
