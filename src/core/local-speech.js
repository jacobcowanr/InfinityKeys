// Generate WAV audio with a fixed installed macOS voice. No cloud route, shell, or user-supplied flags.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const run = promisify(execFile);
export const LOCAL_SPEECH_PATH = '/infinitykeys/media/speech';
export const LOCAL_SPEECH_MAX_TEXT = 1600;
export const LOCAL_SPEECH_MAX_BODY = 12 * 1024;
export const LOCAL_SPEECH_MAX_AUDIO = 8 * 1024 * 1024;

export function speechText(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request) || Object.keys(request).some(k => k !== 'input')
      || typeof request.input !== 'string' || !request.input.trim() || Buffer.byteLength(request.input, 'utf8') > LOCAL_SPEECH_MAX_TEXT
      || /\[\[|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(request.input)) {
    throw new Error('Provide plain text as input, at most 1600 UTF-8 bytes, with no speech markup.');
  }
  return request.input;
}

export function isWav(audio) {
  return Buffer.isBuffer(audio) && audio.length >= 44 && audio.length <= LOCAL_SPEECH_MAX_AUDIO
    && audio.toString('ascii', 0, 4) === 'RIFF' && audio.toString('ascii', 8, 12) === 'WAVE'
    && audio.readUInt32LE(4) === audio.length - 8;
}

export async function renderLocalSpeech(input, { signal } = {}) {
  if (process.platform !== 'darwin') throw new Error('This backend requires macOS.');
  speechText({ input });
  signal?.throwIfAborted();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'infinitykeys-speech-'));
  try {
    const src = path.join(dir, 'text.txt'), out = path.join(dir, 'speech.wav');
    await fs.writeFile(src, input, { mode: 0o600, flag: 'wx' });
    // Input text is never put in argv, run as code, or passed to a selectable destination.
    await run('/usr/bin/say', ['-v', 'Samantha', '-r', '200', '-f', src, '-o', out, '--file-format=WAVE', '--data-format=LEI16@22050'],
      { signal, timeout: 45000, maxBuffer: 64 * 1024 });
    const st = await fs.stat(out);
    if (!st.isFile() || st.size > LOCAL_SPEECH_MAX_AUDIO) throw new Error('The generated audio exceeds the supported size.');
    const wav = await fs.readFile(out);
    if (!isWav(wav)) throw new Error('The speech engine did not produce WAV audio.');
    return wav;
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
