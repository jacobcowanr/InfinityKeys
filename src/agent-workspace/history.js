// Conversations, kept only on this computer: one encrypted file per chat, with the profile's own vault key. The first
// line is the title and dates, so the list opens without decrypting every message.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decrypt, encrypt } from '../core/crypto.js';

const ID = /^[a-f0-9]{24}$/;
export function createHistory({ dir, key }) {
  const file = id => { if (!ID.test(id || '')) throw new Error('That conversation does not exist.'); return path.join(dir(), `${id}.chat`); };
  const head = ({ id, title, created, updated }) => ({ id, title, created, updated });
  let last = 0;
  return {
    list() {
      let names = []; try { names = fs.readdirSync(dir()); } catch {}
      const out = [];
      for (const n of names) { const id = n.replace(/\.chat$/, ''); if (!ID.test(id)) continue; try { const meta = JSON.parse(decrypt(fs.readFileSync(file(id), 'utf8').split('\n', 1)[0], key())); if (meta.id === id) out.push(meta); } catch {} }
      return out.sort((a, b) => b.updated - a.updated);
    },
    get(id) {
      let body; try { body = fs.readFileSync(file(id), 'utf8').split('\n'); } catch { throw new Error('That conversation does not exist.'); }
      const meta = JSON.parse(decrypt(body[0], key()));
      if (meta.id !== id) throw new Error('That conversation does not exist.');
      return { ...meta, ...JSON.parse(decrypt(body[1], key())) };
    },
    save(chat) {
      last = Math.max(Date.now(), last + 1);
      const c = { ...chat, id: chat.id || crypto.randomBytes(12).toString('hex'), title: String(chat.title || '').slice(0, 120), created: chat.created || last, updated: last };
      const { id: _i, title: _t, created: _c, updated: _u, ...rest } = c, to = file(c.id), tmp = `${to}.${process.pid}.tmp`;
      fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, `${encrypt(JSON.stringify(head(c)), key())}\n${encrypt(JSON.stringify(rest), key())}\n`, { mode: 0o600 }); fs.renameSync(tmp, to);
      return c;
    },
    remove(id) { fs.rmSync(file(id), { force: true }); },
    clear() { fs.rmSync(dir(), { recursive: true, force: true }); },
  };
}
