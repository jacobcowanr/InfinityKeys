// What the app and the relay agree on: the signed texts, the code formats and the error sentences.
// The relay has its own copy. test/fixtures/remote-vectors.json keeps the two the same.
import crypto from 'node:crypto';

/** The only sentences a remote caller sees when something goes wrong. */
export const ERRORS = Object.freeze({
  offline: 'InfinityKeys isn\'t reachable. Open it on the computer you linked, then try again.',
  timeout: 'InfinityKeys took too long to answer. Try again.',
  locked: 'InfinityKeys is locked. Unlock it on your computer, then try again.',
  profile: 'InfinityKeys is open with a different profile. Switch to the linked profile, then try again.',
  off: 'Remote connections are turned off in InfinityKeys. Turn them on, then try again.',
  removed: 'This connection was removed in InfinityKeys. Connect again to use it.',
  view_only: 'This connection is View only. To allow checks and changes, remove it in InfinityKeys, then connect again with View and ask.',
  too_many: 'Too many calls. Try again in a few minutes.',
  too_large: 'The answer is too large to send.',
  bad_args: 'That request isn\'t valid. Check the tool\'s inputs.',
  unknown_tool: 'This version of InfinityKeys doesn\'t have that tool. Update the app.',
  failed: 'InfinityKeys couldn\'t finish that. Try again.'
});

/** One field per line, so a line break inside a field would let one field pose as the next. */
function lines(head, fields, tail = []) {
  for (const [name, v] of Object.entries(fields)) {
    if (!/^[\x21-\x7e]+$/.test(String(v ?? ''))) throw new Error(`${name} is missing or has characters that can't be signed`);
  }
  return [head, ...Object.values(fields), ...tail].join('\n');
}

/** What the app signs to approve a connection. */
export const linkText = ({ host, requestId, redirectHost, access, connectionId, expiresAt }) =>
  lines('infinitykeys-link-v1', { host, requestId, redirectHost, access, connectionId, expiresAt });

/** What the app signs to prove which profile it is. */
export const connectText = ({ host, challenge }) => lines('infinitykeys-connect-v1', { host, challenge }, ['1']);

// An Ed25519 private key is 32 bytes. Node wants it with this fixed PKCS #8 header (RFC 8410).
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

/** A new key pair. Both halves are the raw 32 bytes in base64url. */
export function newIdentity() {
  const { x, d } = crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' });
  return { publicKey: x, privateKey: d };
}

export function profileIdOf(publicKey) {
  const raw = Buffer.from(String(publicKey), 'base64url');
  if (raw.length !== 32) throw new Error('Not a public key');
  return crypto.createHash('sha256').update(raw).digest('base64url');
}

export function sign(privateKey, text) {
  const key = crypto.createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(privateKey, 'base64url')]), format: 'der', type: 'pkcs8' });
  return crypto.sign(null, Buffer.from(text, 'utf8'), key).toString('base64url');
}

/** A code as a person types it -> the code, or null. The alphabet has no I, L, O or U. */
export function readCode(typed, length) {
  if (typeof typed !== 'string') return null;
  const code = typed.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === length && /^[0-9A-HJKMNP-TV-Z]+$/.test(code) ? code : null;
}

/** 01123ABCDE -> 01123-ABCDE; the longer finish code goes in fours. */
export const showCode = (code) => code.match(code.length === 10 ? /.{1,5}/g : /.{1,4}/g).join('-');
