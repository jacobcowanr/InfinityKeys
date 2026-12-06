import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const LOCAL_IMAGE_TEXT_PATH = '/infinitykeys/media/image-text';
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const TEXT_MAX_BYTES = 64 * 1024;
// Works both in Electron and when external Node runs the bundled CLI from Contents/Resources/app.
const bundledHelper = fileURLToPath(new URL('../../../infinitykeys-image-text', import.meta.url));
export class ImageTextUnavailable extends Error {}
export class ImageLabelsUnavailable extends Error {}
export class InvalidLabelImage extends Error {}
export class InvalidOcrImage extends Error {}

export function imageTextFormat(header) {
  if (typeof header !== 'string') return null;
  const mime = header.trim().toLowerCase();
  return mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : null;
}

export function validateImageTextInput(raw, format) {
  if (!Buffer.isBuffer(raw) || raw.length < 12 || raw.length > IMAGE_MAX_BYTES) return false;
  if (format === 'png') return raw.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (format === 'jpeg') return raw[0] === 255 && raw[1] === 216 && raw[2] === 255;
  return false;
}

export function validLocalImageDimensions(result) {
  if (!result) return false;
  const { width, height } = result;
  return [width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096) && width * height <= 12_000_000;
}

export function validImageTextResult(result) {
  return validLocalImageDimensions(result) && typeof result.text === 'string' && Buffer.byteLength(result.text) <= TEXT_MAX_BYTES;
}

export async function runLocalImageVision(raw, { format, signal, operation } = {}) {
  if (operation !== 'text' && operation !== 'labels') throw new Error('Unsupported local image operation.');
  const labels = operation === 'labels';
  const Unavailable = labels ? ImageLabelsUnavailable : ImageTextUnavailable;
  const InvalidInput = labels ? InvalidLabelImage : InvalidOcrImage;
  if (process.platform !== 'darwin') throw new Unavailable('Local image recognition requires the macOS desktop build.');
  if (!validateImageTextInput(raw, format)) throw new InvalidInput();
  signal?.throwIfAborted();
  try { await access(bundledHelper, constants.X_OK); }
  catch { throw new Unavailable('The local image helper is missing. Install the macOS desktop build.'); }
  const stdout = await new Promise((resolve, reject) => {
    const child = execFile(bundledHelper, labels ? [format, 'labels'] : [format], {
      signal, timeout: 30000, maxBuffer: labels ? 16 * 1024 : 512 * 1024,
      env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }
    }, (error, output) => {
      if (error?.code === 65) reject(new InvalidInput());
      else if (error) reject(new Error('The local image engine failed.'));
      else resolve(output);
    });
    child.stdin.on('error', () => {}); // A child exit is reported by the execFile callback.
    child.stdin.end(raw);
  });
  signal?.throwIfAborted();
  return JSON.parse(stdout);
}

export async function recognizeLocalImageText(raw, { format, signal } = {}) {
  const result = await runLocalImageVision(raw, { format, signal, operation: 'text' });
  if (!validImageTextResult(result)) throw new Error('Invalid OCR result.');
  return result;
}
