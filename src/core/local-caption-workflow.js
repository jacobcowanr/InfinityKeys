import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { applyGuardrails } from './guardrails.js';
import { captionLocalImage, IMAGE_CAPTION_MAX_BYTES, InvalidCaptionImage, InvalidLocalModel,
  validImageCaptionResult, validLocalModelName, validateImageCaptionInput } from './local-models.js';

export class LocalCaptionBlocked extends Error {
  constructor() { super('A guardrail blocked the generated caption.'); }
}

export { InvalidCaptionImage } from './local-models.js';

// CLI accepts an explicit local file. Desktop callers must use a trusted native file picker, never renderer paths.
export async function readLocalCaptionImage(filePath, { signal } = {}) {
  signal?.throwIfAborted();
  const badFile = () => new InvalidCaptionImage('Choose a regular local PNG or JPEG file no larger than 8 MiB.');
  if (typeof filePath !== 'string' || !filePath || filePath.includes('\0') || /^[\\/]{2}/.test(filePath)) throw badFile();
  const drivePath = process.platform === 'win32' && /^[a-z]:[\\/]/i.test(filePath);
  if (!drivePath && /^[a-z][a-z\d+.-]*:/i.test(filePath)) throw badFile();
  const ext = extname(filePath).toLowerCase();
  const format = ext === '.png' ? 'png' : ['.jpeg', '.jpg'].includes(ext) ? 'jpeg' : null;
  if (!format) throw badFile();
  let fd;
  try {
    const fullPath = resolve(filePath);
    const beforeOpen = await lstat(fullPath, { bigint: true });
    if (!beforeOpen.isFile()) throw badFile();
    fd = await open(fullPath, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const initial = await fd.stat({ bigint: true });
    if (initial.dev !== beforeOpen.dev || initial.ino !== beforeOpen.ino) throw badFile();
    if (!initial.isFile() || initial.size < 1n || initial.size > BigInt(IMAGE_CAPTION_MAX_BYTES)) throw badFile();
    const raw = Buffer.alloc(Number(initial.size));
    for (let at = 0; at < raw.length;) {
      signal?.throwIfAborted();
      const { bytesRead } = await fd.read(raw, at, Math.min(raw.length - at, 256 * 1024), at);
      if (!bytesRead) throw badFile();
      at += bytesRead;
    }
    if ((await fd.read(Buffer.alloc(1), 0, 1, raw.length)).bytesRead) throw badFile();
    const final = await fd.stat({ bigint: true });
    signal?.throwIfAborted();
    if (final.size !== initial.size || final.mtimeNs !== initial.mtimeNs || final.ctimeNs !== initial.ctimeNs ||
        !validateImageCaptionInput(raw, format)) throw badFile();
    return { raw, format };
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof InvalidCaptionImage) throw error;
    throw badFile();
  } finally { await fd?.close(); }
}

export async function captionLocalImageFile(filePath, {
  model, signal, guardrails, secrets = [], ensureActive, captionImpl = captionLocalImage
} = {}) {
  signal?.throwIfAborted();
  if (!validLocalModelName(model)) throw new InvalidLocalModel('Choose an exact installed vision model.');
  ensureActive?.();
  const { raw, format } = await readLocalCaptionImage(filePath, { signal });
  ensureActive?.();
  const output = await captionImpl(raw, { format, model, signal });
  signal?.throwIfAborted();
  ensureActive?.();
  if (!validImageCaptionResult(output) || output.model !== model)
    throw new InvalidCaptionImage('The local model did not return a valid caption.');
  const verdict = applyGuardrails({ messages: [{ role: 'user', content: output.caption }] },
    { ...guardrails, secrets: 'block' }, { secrets });
  if (verdict.blocked) throw new LocalCaptionBlocked();
  const checked = { model, caption: verdict.body.messages[0].content };
  if (!validImageCaptionResult(checked)) throw new LocalCaptionBlocked();
  return checked;
}
