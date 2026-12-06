import assert from "node:assert/strict";
import { test } from "vitest";
import { base64ToBytes } from "./bytes";
import {
  DEFAULT_KDF,
  deriveAesKey,
  openVault,
  openWithKey,
  sealVault,
  sealWithKey,
  VAULT_KDF_ITERATIONS,
  type VaultDocument,
} from "./vault";

const FAKE = "sk-test-FAKE-NOT-A-REAL-KEY";
const PASSPHRASE = "correct horse battery";

function sample(): VaultDocument {
  return {
    entries: [
      {
        id: "entry-1",
        provider: "OpenAI",
        label: "Demo chat",
        secret: FAKE,
        notes: "obviously fake",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
}

test("round-trips a vault and uses PBKDF2-SHA-256 at 600k iterations", async () => {
  const document = sample();
  const sealed = await sealVault(document, PASSPHRASE);
  assert.equal(sealed.version, 1);
  assert.equal(sealed.kdf_params.name, "PBKDF2");
  assert.equal(sealed.kdf_params.hash, "SHA-256");
  assert.equal(sealed.kdf_params.iterations, VAULT_KDF_ITERATIONS);
  assert.equal(sealed.kdf_params.iterations, 600_000);
  assert.equal(base64ToBytes(sealed.kdf_salt).length, 16);
  assert.ok(!sealed.ciphertext.includes(FAKE));
  assert.ok(!sealed.ciphertext.includes(PASSPHRASE));

  const opened = await openVault(sealed, PASSPHRASE);
  assert.deepEqual(opened.document, document);
});

test("two seals of the same vault differ, because the IV is random", async () => {
  const document = sample();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveAesKey(PASSPHRASE, salt, DEFAULT_KDF);
  const first = await sealWithKey(document, key);
  const second = await sealWithKey(document, key);
  assert.notEqual(first, second);
  assert.deepEqual(await openWithKey(first, key), document);
  assert.deepEqual(await openWithKey(second, key), document);
});

test("a wrong passphrase does not open the vault", async () => {
  const sealed = await sealVault(sample(), PASSPHRASE);
  await assert.rejects(() => openVault(sealed, "this is not the passphrase"), /Wrong passphrase|tampered/);
});

test("tampering with the ciphertext is detected", async () => {
  const sealed = await sealVault(sample(), PASSPHRASE);
  const packed = base64ToBytes(sealed.ciphertext);
  packed[packed.length - 1] ^= 0xff;
  const tampered = {
    ...sealed,
    ciphertext: btoa(String.fromCharCode(...packed)),
  };
  await assert.rejects(() => openVault(tampered, PASSPHRASE), /tampered|Wrong passphrase/);
});
