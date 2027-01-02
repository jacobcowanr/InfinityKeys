import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { ERRORS, linkText, connectText, newIdentity, profileIdOf, sign, readCode, showCode } from '../src/core/remote-protocol.js';

const V = JSON.parse(fs.readFileSync(new URL('./fixtures/remote-vectors.json', import.meta.url), 'utf8'));
const verify = (publicKey, text, signature) => crypto.verify(null, Buffer.from(text),
  crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' }), Buffer.from(signature, 'base64url'));

test('the signed texts match the shared vectors byte for byte', () => {
  assert.equal(linkText(V.link.input), V.link.text);
  assert.equal(connectText(V.connect.input), V.connect.text);
});

test('signatures match the shared vectors', () => {
  assert.equal(sign(V.privateKey, V.link.text), V.link.signature);
  assert.equal(sign(V.privateKey, V.connect.text), V.connect.signature);
});

test('the profile ID comes from the public key', () => {
  assert.equal(profileIdOf(V.publicKey), V.profileId);
  assert.equal(profileIdOf(V.publicKey).length, 43);
});

test('a public key that is not 32 bytes has no profile ID', () => {
  assert.throws(() => profileIdOf('c2hvcnQ'), /public key/i);
});

test('a line break in a field cannot add or move a signed line', () => {
  assert.throws(() => linkText({ ...V.link.input, redirectHost: 'good.example\nmanage' }), /redirectHost/);
  assert.throws(() => linkText({ ...V.link.input, connectionId: undefined }), /connectionId/);
  assert.throws(() => connectText({ host: 'a\r', challenge: 'b' }), /host/);
});

test('a new identity signs, and each one is different', () => {
  const a = newIdentity(); const b = newIdentity();
  assert.ok(verify(a.publicKey, 'hello', sign(a.privateKey, 'hello')));
  assert.ok(!verify(b.publicKey, 'hello', sign(a.privateKey, 'hello')));
  assert.equal(Buffer.from(a.publicKey, 'base64url').length, 32);
});

test('typed codes forgive case, spaces, dashes and look-alikes', () => {
  assert.equal(readCode(' oil23-abcde ', 10), '01123ABCDE');
  assert.equal(readCode('abcd efgh jkmn pqrs', 16), 'ABCDEFGHJKMNPQRS');
});

test('a code with a wrong letter or length is refused', () => {
  for (const bad of ['01123ABCDU', '01123ABCD', '01123ABCDEF', '', null, undefined, 1234567890]) assert.equal(readCode(bad, 10), null, String(bad));
});

test('codes are shown in groups', () => {
  assert.equal(showCode('01123ABCDE'), '01123-ABCDE');
  assert.equal(showCode('ABCDEFGHJKMNPQRS'), 'ABCD-EFGH-JKMN-PQRS');
});

test('every error has a sentence to show', () => {
  assert.deepEqual(Object.keys(ERRORS).sort(), ['bad_args', 'failed', 'locked', 'off', 'offline', 'profile', 'removed', 'timeout', 'too_large', 'too_many', 'unknown_tool', 'view_only']);
  for (const text of Object.values(ERRORS)) assert.match(text, /^[A-Z].*\.$/);
});
