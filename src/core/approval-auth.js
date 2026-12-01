// Proof that an approval request and its answer come from processes that can open this vault.
//
// The MCP server asks the running app, over loopback, to let the person at the Mac Allow or Deny. Without proof, any
// program that grabbed the gateway port while the app was closed could answer "approved" (and used to be handed the
// universal key with the question). Both sides derive the same key from the vault's data key, so neither the key nor the
// universal key crosses the wire, and an answer is only believed when it signs the caller's fresh nonce.
import crypto from 'node:crypto';
import { getDataKey } from './crypto.js';

const key = () => crypto.createHmac('sha256', getDataKey({ allowCreate: false })).update('infinitykeys-approval-v1').digest();

export const APPROVAL_HEADER = 'x-infinitykeys-approval';
export const APPROVAL_MAX_AGE_MS = 120_000;
export const approvalMac = (...parts) => crypto.createHmac('sha256', key()).update(JSON.stringify(parts)).digest('hex');
export function macMatches(given, ...parts) {
  try {
    const a = Buffer.from(String(given || ''), 'utf8'), b = Buffer.from(approvalMac(...parts), 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}
