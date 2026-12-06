import { recognizeLocalImageText, validImageTextResult } from './local-image-text.js';
export { ImageTextUnavailable as VideoTextUnavailable } from './local-image-text.js';

export const LOCAL_VIDEO_TEXT_PATH = '/infinitykeys/media/video-text';
export const LOCAL_VIDEO_TEXT_MAX_BODY = 16 * 1024 * 1024;
const MAX_FRAME_BYTES = 2 * 1024 * 1024;
const MAX_DURATION_SECONDS = 30;
const MAX_FRAME_RATE = 60;
const MAX_SAMPLES = 6;
const TEXT_MAX_BYTES = 64 * 1024;

export class InvalidOcrVideo extends Error {
  constructor() { super('Use a video-only MJPEG AVI file, up to 30 seconds, 1920×1080 or smaller, and at most 16 MiB.'); }
}
function invalid() { throw new InvalidOcrVideo(); }

export function localVideoTextFormat(header) {
  return typeof header === 'string' && ['video/x-msvideo', 'video/avi'].includes(header.trim().toLowerCase()) ? 'avi' : null;
}

function* chunks(raw, start, stop, max = 32) {
  for (let offset = start, count = 0; offset < stop;) {
    if (++count > max || stop - offset < 8) invalid();
    const type = raw.toString('latin1', offset, offset + 4);
    const begin = offset + 8;
    const end = begin + raw.readUInt32LE(offset + 4);
    offset = end + ((end - begin) & 1);
    if (offset > stop) invalid();
    yield { type, begin, end, size: end - begin };
  }
}
const is = (raw, start, value) => raw.toString('latin1', start, start + value.length) === value;
const noDuplicate = (previous, value) => { if (previous) invalid(); return value; };

function validateHeaders(raw, { begin, end }) {
  let main, stream, format;
  for (const part of chunks(raw, begin + 4, end)) {
    if (part.type === 'avih' && part.size === 56) main = noDuplicate(main, part.begin);
    else if (part.type === 'LIST' && part.size >= 4 && is(raw, part.begin, 'strl')) {
      for (const chunk of chunks(raw, part.begin + 4, part.end)) {
        if (chunk.type === 'strh' && chunk.size === 56) stream = noDuplicate(stream, chunk.begin);
        else if (chunk.type === 'strf' && chunk.size === 40) format = noDuplicate(format, chunk.begin);
        else if (!['JUNK', 'vprp'].includes(chunk.type)) invalid();
      }
      if (!stream || !format) invalid();
    } else if (part.type !== 'JUNK') invalid();
  }
  if (!main || !stream || !format || !is(raw, stream, 'vidsMJPG') || !is(raw, format + 16, 'MJPG') ||
      raw.readUInt32LE(main + 24) !== 1 || raw.readUInt32LE(stream + 28) !== 0 ||
      raw.readUInt32LE(stream + 44) !== 0 || raw.readUInt32LE(format) !== 40 ||
      raw.readUInt16LE(format + 12) !== 1 || raw.readUInt16LE(format + 14) !== 24) invalid();
  const width = raw.readUInt32LE(main + 32), height = raw.readUInt32LE(main + 36);
  const frames = raw.readUInt32LE(main + 16), rate = raw.readUInt32LE(stream + 24), scale = raw.readUInt32LE(stream + 20);
  if (!width || !height || Math.max(width, height) > 1920 || Math.min(width, height) > 1080 ||
      width !== raw.readInt32LE(format + 4) || height !== raw.readInt32LE(format + 8) ||
      !frames || frames !== raw.readUInt32LE(stream + 32) || !scale || !rate ||
      rate / scale > MAX_FRAME_RATE || frames > MAX_DURATION_SECONDS * rate / scale ||
      Math.abs(raw.readUInt32LE(main) - 1e6 * scale / rate) > 2) invalid();
  return { width, height, frames, rate, scale };
}

// Accept only complete 8-bit baseline JPEG with one scan and known framed dimensions.
// Discard APP markers and comments so ImageIO receives neither embedded images nor metadata.
function cleanJpeg(raw, width, height, sample) {
  if (raw.length < 12 || raw.length > MAX_FRAME_BYTES || raw[0] !== 255 || raw[1] !== 216) invalid();
  const parts = sample ? [raw.subarray(0, 2)] : null;
  let frame = false, tables = 0;
  for (let at = 2, segments = 0; at + 4 <= raw.length && ++segments <= 64;) {
    const start = at;
    if (raw[at++] !== 255) invalid();
    const marker = raw[at++];
    const size = raw.readUInt16BE(at);
    if (size < 2 || at + size > raw.length) invalid();
    const end = at + size;
    if (marker === 0xc0) {
      if (frame || size !== 17 || raw[at + 2] !== 8 || raw.readUInt16BE(at + 3) !== height ||
          raw.readUInt16BE(at + 5) !== width || raw[at + 7] !== 3) invalid();
      frame = true;
    } else if (marker === 0xda) {
      if (!frame || tables !== 3 || size !== 12 || raw[at + 2] !== 3 ||
          raw[end - 3] !== 0 || raw[end - 2] !== 63 || raw[end - 1] !== 0) invalid();
      for (let i = end; i + 1 < raw.length; i++) {
        if (raw[i] !== 255) continue;
        const next = raw[++i];
        if (next === 0 || (next >= 0xd0 && next <= 0xd7)) continue;
        if (next !== 217 || i + 1 !== raw.length) invalid();
        if (parts) { parts.push(raw.subarray(start)); return Buffer.concat(parts); }
        return;
      }
      invalid();
    } else if (marker === 0xdb) tables |= 1;
    else if (marker === 0xc4) tables |= 2;
    else if (marker === 0xdd && size === 4) { /* restart interval */ }
    else if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) { at = end; continue; }
    else invalid();
    parts?.push(raw.subarray(start, end));
    at = end;
  }
  invalid();
}

export function validateLocalVideo(raw) {
  if (!Buffer.isBuffer(raw) || raw.length < 12 || raw.length > LOCAL_VIDEO_TEXT_MAX_BODY ||
      !is(raw, 0, 'RIFF') || raw.readUInt32LE(4) !== raw.length - 8 || !is(raw, 8, 'AVI ')) invalid();
  let header, movie, index;
  for (const chunk of chunks(raw, 12, raw.length)) {
    if (chunk.type === 'LIST' && chunk.size >= 4 && is(raw, chunk.begin, 'hdrl')) header = noDuplicate(header, chunk);
    else if (chunk.type === 'LIST' && chunk.size >= 4 && is(raw, chunk.begin, 'movi')) movie = noDuplicate(movie, chunk);
    else if (chunk.type === 'idx1') index = noDuplicate(index, chunk);
    else if (chunk.type !== 'JUNK' && !(chunk.type === 'LIST' && chunk.size >= 4 && is(raw, chunk.begin, 'INFO'))) invalid();
  }
  if (!header || !movie) invalid();
  const { width, height, frames, rate, scale } = validateHeaders(raw, header);
  if (index && index.size !== 16 * frames) invalid(); // Never trust or use index offsets.
  const durationMs = Math.ceil(frames * scale * 1000 / rate);
  const sampleCount = Math.min(frames, MAX_SAMPLES, 1 + Math.ceil(durationMs / 5000));
  const sampleFrames = new Set(Array.from({ length: sampleCount }, (_, i) =>
    sampleCount === 1 ? 0 : Math.round(i * (frames - 1) / (sampleCount - 1))));
  const samples = [];
  let frame = 0;
  for (const chunk of chunks(raw, movie.begin + 4, movie.end, frames)) {
    if (chunk.type !== '00dc') invalid();
    const jpeg = cleanJpeg(raw.subarray(chunk.begin, chunk.end), width, height, sampleFrames.has(frame));
    if (jpeg) samples.push({ jpeg, timestampMs: Math.floor(frame * scale * 1000 / rate) });
    frame++;
  }
  if (frame !== frames) invalid();
  return { width, height, durationMs, samples };
}

export function validVideoTextResult(result) {
  if (!result || !Number.isInteger(result.width) || !Number.isInteger(result.height) ||
      Math.min(result.width, result.height) < 1 || Math.max(result.width, result.height) > 1920 ||
      Math.min(result.width, result.height) > 1080 || !Number.isInteger(result.durationMs) ||
      result.durationMs < 1 || result.durationMs > MAX_DURATION_SECONDS * 1000 ||
      !Array.isArray(result.frames) || !result.frames.length || result.frames.length > MAX_SAMPLES) return false;
  let bytes = 0, last = -1;
  for (const frame of result.frames) {
    if (!frame || !Number.isInteger(frame.timestampMs) || frame.timestampMs <= last ||
        frame.timestampMs >= result.durationMs || typeof frame.text !== 'string') return false;
    last = frame.timestampMs;
    bytes += Buffer.byteLength(frame.text);
    if (bytes > TEXT_MAX_BYTES) return false;
  }
  return true;
}

export async function recognizeLocalVideoText(video, { signal, recognize = recognizeLocalImageText } = {}) {
  const frames = [];
  const deadline = AbortSignal.timeout(30_000);
  const bounded = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let bytes = 0;
  for (const { jpeg, timestampMs } of video.samples) {
    bounded.throwIfAborted();
    const result = await recognize(jpeg, { format: 'jpeg', signal: bounded });
    if (!validImageTextResult(result) || result.width !== video.width || result.height !== video.height)
      throw new Error('Invalid video OCR result.');
    bytes += Buffer.byteLength(result.text);
    if (bytes > TEXT_MAX_BYTES) throw new Error('Video OCR exceeded the output limit.');
    frames.push({ timestampMs, text: result.text });
  }
  const result = { width: video.width, height: video.height, durationMs: video.durationMs, frames };
  if (!validVideoTextResult(result)) throw new Error('Invalid video OCR result.');
  return result;
}
