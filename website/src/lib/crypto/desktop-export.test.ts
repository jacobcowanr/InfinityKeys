import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "vitest";
import { decryptDesktopExport } from "./desktop-export";

const FAKE = "sk-test-FAKE-NOT-A-REAL-KEY";

/**
 * Builds a file the same way the Mac app's encryptExport does, with a lower
 * scrypt cost so the test stays quick. The reader accepts N from 2^14 to 2^17.
 */
function encryptLikeTheApp(password: string, secret: string, N = 2 ** 14): string {
  const kdf = { N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const header: Record<string, unknown> = {
    format: "infinitykeys-export",
    version: 1,
    encrypted: true,
    exportedAt: "2026-01-01T00:00:00.000Z",
    app: { name: "InfinityKeys", version: "test" },
    counts: { keys: 1, credentials: 1, oauthTokens: 0 },
    kdf: { name: "scrypt", N: kdf.N, r: kdf.r, p: kdf.p, salt: salt.toString("base64") },
    cipher: { name: "aes-256-gcm", iv: iv.toString("base64") },
  };
  const aad = Buffer.from(
    JSON.stringify({
      format: header.format,
      version: header.version,
      kdf: header.kdf,
      cipher: { name: "aes-256-gcm" },
    }),
  );
  const key = crypto.scryptSync(String(password).normalize("NFKC"), salt, 32, kdf);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const payload = {
    keys: [
      {
        provider: "OpenAI",
        name: "Demo",
        label: "Demo chat",
        note: "obviously fake",
        value: secret,
      },
    ],
    credentials: [{ provider: "s3", name: "bucket" }],
    oauthTokens: [],
  };
  const body = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  (header.cipher as { tag?: string }).tag = cipher.getAuthTag().toString("base64");
  return JSON.stringify({ ...header, data: body.toString("base64") });
}

test("reads an encrypted desktop export produced the way the Mac app writes it", async () => {
  const file = encryptLikeTheApp("export-password", FAKE);
  const result = await decryptDesktopExport(file, "export-password");
  assert.equal(result.keys.length, 1);
  assert.equal(result.keys[0]?.secret, FAKE);
  assert.equal(result.keys[0]?.provider, "OpenAI");
  assert.equal(result.keys[0]?.label, "Demo chat");
  assert.equal(result.keys[0]?.notes, "obviously fake");
  assert.equal(result.skippedCredentials, 1);
  assert.ok(!file.includes(FAKE));
});

test("a wrong export password fails", async () => {
  const file = encryptLikeTheApp("export-password", FAKE);
  await assert.rejects(() => decryptDesktopExport(file, "nope-nope-nope"), /Wrong export password|damaged/);
});

test("a tampered export fails", async () => {
  const parsed = JSON.parse(encryptLikeTheApp("export-password", FAKE)) as { data: string };
  const bytes = Buffer.from(parsed.data, "base64");
  bytes[bytes.length - 1] ^= 0xff;
  parsed.data = bytes.toString("base64");
  await assert.rejects(
    () => decryptDesktopExport(JSON.stringify(parsed), "export-password"),
    /Wrong export password|damaged/,
  );
});

test("a plain export is refused", async () => {
  const plain = JSON.stringify({
    format: "infinitykeys-export",
    version: 1,
    encrypted: false,
    keys: [{ value: FAKE, provider: "OpenAI", label: "Demo" }],
  });
  await assert.rejects(() => decryptDesktopExport(plain, "export-password"), /plain export/);
});
