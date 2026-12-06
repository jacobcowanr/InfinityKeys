import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertLocalVideo, InvalidLocalVideo, LOCAL_VIDEO_CONVERT_MAX_BYTES } from '../src/core/local-video-convert.js';
import { validateLocalVideo } from '../src/core/local-video-text.js';

const ffmpeg = ['/opt/homebrew', '/usr/local'].map(root => join(root, 'bin', 'ffmpeg'))
  .find(bin => existsSync(bin) && existsSync(join(bin, '..', 'ffprobe')));
const native = process.platform === 'darwin' && !!ffmpeg;
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'local-video-convert-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('local video conversion respects cancellation before opening anything', async () => {
  const c = new AbortController();
  c.abort();
  await assert.rejects(convertLocalVideo('sample.mp4', { signal: c.signal }), { name: 'AbortError' });
});

test('local conversion rejects URLs, symlinks, spoofed file wrappers and oversize data', { skip: !native }, async t => {
  const dir = await temp(t);
  const file = join(dir, 'pretend.mp4');
  await writeFile(file, '#EXTM3U\nhttps://example.test/sample.mp4');
  const link = join(dir, 'linked.mp4');
  await symlink(file, link);
  const big = join(dir, 'large.mov');
  await writeFile(big, '');
  await truncate(big, LOCAL_VIDEO_CONVERT_MAX_BYTES + 1);
  for (const path of ['https://example.test/sample.mp4', 'file:///tmp/sample.mov', link, file, big])
    await assert.rejects(convertLocalVideo(path), InvalidLocalVideo);
});

test('offline sandbox produces strict MJPEG AVI from real MP4 and MOV and rejects clips above 30 seconds', { skip: !native }, async t => {
  const dir = await temp(t);
  for (const [name, seconds, rate] of [['video.mp4', 2, 5], ['video.mov', 2, 5], ['long.mp4', 31, 1]]) {
    const input = join(dir, name);
    execFileSync(ffmpeg, ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=white:s=320x180:r=${rate}`,
      '-t', String(seconds), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', input], { timeout: 10000 });
    if (seconds > 30) {
      await assert.rejects(convertLocalVideo(input), /0.5 and 30 seconds/);
    } else {
      const video = validateLocalVideo(await convertLocalVideo(input));
      assert.deepEqual([video.width, video.height, video.durationMs], [960, 540, 2000]);
      assert.deepEqual(video.samples.map(s => s.timestampMs), [0, 1500]);
    }
  }
});
