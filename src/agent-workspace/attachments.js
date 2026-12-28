// A file the owner attached to a message: text goes into the message, pictures go along as pictures.
import fs from 'node:fs';
import path from 'node:path';
import { realish } from './sandbox.js';

const TEXT_MAX = 100 * 1024, IMAGE_MAX = 5 * 1024 * 1024;
const MAGIC = [['image/png', b => b.subarray(0, 4).toString('hex') === '89504e47'], ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['image/gif', b => /^GIF8/.test(b.subarray(0, 4).toString('latin1'))], ['image/webp', b => b.subarray(8, 12).toString('latin1') === 'WEBP']];

export function readAttachment(file, hidden = []) {
  const real = realish(file); if (hidden.map(realish).some(h => real === h || real.startsWith(h + path.sep))) throw new Error('InfinityKeys\' own files can\'t be attached.');
  const st = fs.statSync(real); if (!st.isFile()) throw new Error('That is not a file.'); if (st.size > IMAGE_MAX) throw new Error('That file is too large.');
  const b = fs.readFileSync(real), name = path.basename(file), mime = MAGIC.find(([, is]) => is(b))?.[0];
  if (mime) return { kind: 'image', name, mime, data: b.toString('base64') };
  if (b.includes(0)) throw new Error('Only text files and pictures can be attached.');
  if (st.size > TEXT_MAX) throw new Error('That file is too large.');
  return { kind: 'text', name, text: b.toString('utf8') };
}
