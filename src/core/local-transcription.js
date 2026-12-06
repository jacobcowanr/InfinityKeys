// Offline speech-to-text. Only bounded audio files are accepted; no microphone, URLs, cloud backend, or user flags.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { createReadStream, constants } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { canonicalizeAiff, stripAndValidateMp3 } from './local-audio-formats.js';

const run = promisify(execFile);
export const LOCAL_TRANSCRIBE_PATH = '/infinitykeys/media/transcribe';
export const LOCAL_TRANSCRIBE_MAX_BODY = 16 * 1024 * 1024;
const MAX_SECONDS = 120;
const TARGET_HZ = 16000;
const MODEL_SIZE = 147964211;
const MODEL_HASH = 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002';
const BINARIES = ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli'];
const formatError = () => new Error('Use a mono 16-bit PCM WAV file, 8–48 kHz and no more than 2 minutes.');

export class TranscriptionUnavailable extends Error {}

const invalidAudio = () => new Error('Use a valid MP3 or 16-bit PCM AIFF file no more than 2 minutes long.');
const MIME_FORMAT = new Map([
  ['audio/wav', 'wav'], ['audio/x-wav', 'wav'], ['audio/mpeg', 'mp3'], ['audio/mp3', 'mp3'],
  ['audio/aiff', 'aiff'], ['audio/x-aiff', 'aiff']
]);

export function localTranscriptionFormat(contentType) {
  if (typeof contentType !== 'string') return null;
  return MIME_FORMAT.get(contentType.trim().toLowerCase()) ?? null;
}

export async function normalizeTranscriptionAudio(raw, { format, signal } = {}) {
  signal?.throwIfAborted();
  if (format === 'wav') return normalizeTranscriptionWav(raw);
  if (!Buffer.isBuffer(raw) || !raw.length || raw.length > LOCAL_TRANSCRIBE_MAX_BODY) throw invalidAudio();
  // Validate first so mislabeled or malformed audio never reaches the native decoder.
  let audio;
  if (format === 'mp3') audio = stripAndValidateMp3(raw, MAX_SECONDS, invalidAudio);
  else if (format === 'aiff') audio = canonicalizeAiff(raw, MAX_SECONDS, invalidAudio);
  else throw invalidAudio();
  if (process.platform !== 'darwin') throw new TranscriptionUnavailable('Local audio conversion is available only on macOS.');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'infinitykeys-audio-'));
  try {
    const input = path.join(dir, 'input.' + format), output = path.join(dir, 'output.wav');
    await fs.writeFile(input, audio, { mode: 0o600, flag: 'wx', signal });
    await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', input, output], {
      signal, timeout: 20000, maxBuffer: 32 * 1024, env: { PATH: '/usr/bin:/bin', TMPDIR: dir }
    });
    const meta = await fs.lstat(output);
    if (!meta.isFile() || meta.size > 44 + MAX_SECONDS * TARGET_HZ * 2 + 4096) throw invalidAudio();
    return normalizeTranscriptionWav(await fs.readFile(output, { signal }));
  } catch {
    signal?.throwIfAborted();
    throw invalidAudio(); // Do not expose native tool output or temporary file paths.
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

// Rebuild canonical PCM instead of forwarding arbitrary RIFF chunks to the decoder. Resampling is local.
export function normalizeTranscriptionWav(wav) {
  if (!Buffer.isBuffer(wav) || wav.length < 46 || wav.length > LOCAL_TRANSCRIBE_MAX_BODY
      || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE'
      || wav.readUInt32LE(4) !== wav.length - 8) throw formatError();
  let rate = 0, data = null, offset = 12, chunks = 0;
  while (offset + 8 <= wav.length && ++chunks <= 512) {
    const id = wav.toString('latin1', offset, offset + 4);
    const n = wav.readUInt32LE(offset + 4);
    const start = offset + 8, end = start + n;
    if (end + (n % 2) > wav.length) throw formatError();
    if (id === 'fmt ') {
      if (rate || n < 16 || wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start + 2) !== 1
          || wav.readUInt16LE(start + 12) !== 2 || wav.readUInt16LE(start + 14) !== 16) throw formatError();
      rate = wav.readUInt32LE(start + 4);
      if (rate < 8000 || rate > 48000 || wav.readUInt32LE(start + 8) !== rate * 2) throw formatError();
    } else if (id === 'data') {
      if (data || !n || n % 2) throw formatError();
      data = wav.subarray(start, end);
    }
    offset = end + (n % 2);
  }
  if (!rate || !data || offset !== wav.length || chunks > 512 || data.length / 2 > rate * MAX_SECONDS) throw formatError();
  const samples = data.length / 2;
  const targetSamples = Math.max(1, Math.floor(samples * TARGET_HZ / rate));
  const output = Buffer.alloc(44 + targetSamples * 2);
  output.write('RIFF', 0); output.writeUInt32LE(output.length - 8, 4);
  output.write('WAVEfmt ', 8); output.writeUInt32LE(16, 16);
  output.writeUInt16LE(1, 20); output.writeUInt16LE(1, 22);
  output.writeUInt32LE(TARGET_HZ, 24); output.writeUInt32LE(TARGET_HZ * 2, 28);
  output.writeUInt16LE(2, 32); output.writeUInt16LE(16, 34);
  output.write('data', 36); output.writeUInt32LE(targetSamples * 2, 40);
  if (rate === TARGET_HZ) data.copy(output, 44);
  else {
    // Linear interpolation with a bounded output buffer and no dependency on the input metadata.
    for (let j = 0; j < targetSamples; j++) {
      const position = j * rate / TARGET_HZ, prev = Math.floor(position);
      const a = data.readInt16LE(prev * 2), b = data.readInt16LE(Math.min(prev + 1, samples - 1) * 2);
      output.writeInt16LE(Math.round(a + (b - a) * (position - prev)), 44 + j * 2);
    }
  }
  return output;
}

async function verifiedEngine(signal) {
  let binary;
  for (const candidate of BINARIES) {
    try { await fs.access(candidate, constants.X_OK); binary = candidate; break; } catch {}
  }
  const model = path.join(os.homedir(), '.local/share/infinitykeys-whisper/ggml-base.en.bin');
  if (binary) {
    try {
      const meta = await fs.lstat(model);
      if (meta.isFile() && meta.size === MODEL_SIZE) {
        const hash = createHash('sha256');
        for await (const bytes of createReadStream(model, { signal })) hash.update(bytes);
        if (hash.digest('hex') === MODEL_HASH) return { binary, model };
      }
    } catch {}
  }
  throw new TranscriptionUnavailable('Install whisper.cpp and the verified base.en model before using local transcription.');
}

export async function transcribeLocalWav(wav, { signal } = {}) {
  if (process.platform !== 'darwin') throw new TranscriptionUnavailable('Local transcription is available only on macOS.');
  signal?.throwIfAborted();
  const { binary, model } = await verifiedEngine(signal);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'infinitykeys-transcribe-'));
  try {
    const input = path.join(dir, 'audio.wav'), output = path.join(dir, 'result');
    await fs.writeFile(input, wav, { mode: 0o600, flag: 'wx' });
    await run(binary, ['-m', model, '-f', input, '-l', 'en', '-t', '4', '-ng', '-nt', '-np', '-otxt', '-of', output], {
      signal, timeout: 120000, maxBuffer: 256 * 1024, env: { PATH: '/usr/bin:/bin' }
    });
    const meta = await fs.stat(output + '.txt');
    if (!meta.isFile() || meta.size > 256 * 1024) throw new Error('Transcript exceeded the expected size.');
    return (await fs.readFile(output + '.txt', 'utf8')).trim();
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
