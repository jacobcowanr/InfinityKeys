import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { InvalidOcrVideo, LOCAL_VIDEO_TEXT_MAX_BODY, localVideoTextFormat, recognizeLocalVideoText,
  validateLocalVideo, validVideoTextResult } from '../src/core/local-video-text.js';

// Generated with two synthetic text slides in FFmpeg's MJPEG/AVI muxer; no external fixture dependencies.
const source = readFileSync(new URL('./fixtures/local-video-text.avi', import.meta.url));

test('local video OCR accepts bounded video-only MJPEG; samples independently with timestamps', async () => {
  assert.equal(localVideoTextFormat('video/x-msvideo'), 'avi');
  assert.equal(localVideoTextFormat('video/avi'), 'avi');
  for (const mime of ['video/mp4', 'video/x-msvideo; x=1', 'application/vnd.apple.mpegurl']) assert.equal(localVideoTextFormat(mime), null);
  const video = validateLocalVideo(source);
  assert.deepEqual([video.width, video.height, video.durationMs], [640, 200, 2000]);
  assert.deepEqual(video.samples.map(s => s.timestampMs), [0, 1000]);
  let calls = 0;
  const result = await recognizeLocalVideoText(video, { recognize: async (jpeg, { format }) => {
    assert.equal(format, 'jpeg');
    assert.deepEqual(jpeg.subarray(0, 3), Buffer.from([255, 216, 255]));
    assert.equal(jpeg.includes(Buffer.from('JFIF')), false);
    return { text: ['LOCAL VIDEO TEST', 'SECOND FRAME'][calls++], width: 640, height: 200 };
  } });
  assert.deepEqual(result, { width: 640, height: 200, durationMs: 2000, frames: [
    { timestampMs: 0, text: 'LOCAL VIDEO TEST' }, { timestampMs: 1000, text: 'SECOND FRAME' }
  ] });
});

test('AVI validation fails closed on different codecs, audio tracks, format misrepresentation and size limits', () => {
  const mutate = fn => { const copy = Buffer.from(source); fn(copy); return copy; };
  const bad = [
    Buffer.from('https://example.test/sample.avi'),
    source.subarray(0, -1),
    Buffer.alloc(LOCAL_VIDEO_TEXT_MAX_BODY + 1),
    mutate(a => a.write('H264', a.indexOf('vidsMJPG') + 4)),
    mutate(a => a.writeUInt32LE(2, a.indexOf('avih') + 8 + 24)),
    mutate(a => a.writeUInt32LE(61, a.indexOf('vidsMJPG') + 24)),
    mutate(a => a.write('00wb', a.indexOf('movi') + 4)),
    mutate(a => a.writeUInt16BE(199, a.indexOf(Buffer.from([255, 192])) + 5))
  ];
  for (const candidate of bad) assert.throws(() => validateLocalVideo(candidate), InvalidOcrVideo);
});

test('timestamped OCR fails closed on mismatched raster dimensions, abusive output and cancellation', async () => {
  const video = validateLocalVideo(source);
  await assert.rejects(recognizeLocalVideoText(video, {
    recognize: async () => ({ text: '', width: 640, height: 199 })
  }), /Invalid video OCR result/);
  await assert.rejects(recognizeLocalVideoText(video, {
    recognize: async () => ({ text: '·'.repeat(20_000), width: 640, height: 200 })
  }), /output limit/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(recognizeLocalVideoText(video, {
    signal: controller.signal,
    recognize: () => assert.fail('canceled OCR should not run')
  }), { name: 'AbortError' });
  assert.equal(validVideoTextResult({ width: 640, height: 200, durationMs: 2000,
    frames: [{ timestampMs: 0, text: '' }, { timestampMs: 0, text: '' }] }), false);
});
