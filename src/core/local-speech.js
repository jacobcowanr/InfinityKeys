// Generate WAV audio with installed system voices only, no cloud route or user-supplied flags.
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

// Fixed PowerShell program sent directly to the OS binary. Only our temporary
// paths are in the child environment; request text is read as UTF-8 data, never code.
const windowsSpeechProgram = Buffer.from(`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $speaker.SetOutputToWaveFile($env:IK_SPEECH_OUT)
  $speaker.Speak([System.IO.File]::ReadAllText($env:IK_SPEECH_IN, [System.Text.Encoding]::UTF8))
  $speaker.SetOutputToNull()
} finally { $speaker.Dispose() }
`, 'utf16le').toString('base64');

export async function renderLocalSpeech(input, { signal } = {}) {
  if (!['darwin', 'win32'].includes(process.platform)) throw new Error('Local speech requires macOS or Windows.');
  speechText({ input });
  signal?.throwIfAborted();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'infinitykeys-speech-'));
  try {
    const src = path.join(dir, 'text.txt'), out = path.join(dir, 'speech.wav');
    await fs.writeFile(src, input, { mode: 0o600, flag: 'wx' });
    // Input text is never put in argv, run as code, or passed to a selectable destination.
    const options = { signal, timeout: 45000, maxBuffer: 64 * 1024 };
    if (process.platform === 'win32') {
      const systemRoot = process.env.SystemRoot || 'C:\\Windows';
      await run(path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NoLogo', '-NonInteractive', '-EncodedCommand', windowsSpeechProgram],
        { ...options, windowsHide: true, env: { SystemRoot: systemRoot, WINDIR: systemRoot, TEMP: dir, TMP: dir, IK_SPEECH_IN: src, IK_SPEECH_OUT: out } });
    } else {
      await run('/usr/bin/say', ['-v', 'Samantha', '-r', '200', '-f', src, '-o', out, '--file-format=WAVE', '--data-format=LEI16@22050'],
        options);
    }
    const st = await fs.stat(out);
    if (!st.isFile() || st.size > LOCAL_SPEECH_MAX_AUDIO) throw new Error('The generated audio exceeds the supported size.');
    const wav = await fs.readFile(out);
    if (!isWav(wav)) throw new Error('The speech engine did not produce WAV audio.');
    return wav;
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
