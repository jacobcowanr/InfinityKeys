import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { POST } from "./route";

const origin = "https://vault.example";
const keyId = randomBytes(32);
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const jwk = publicKey.export({ format: "jwk" });
const coseKey = isoCBOR.encode(new Map<number, number | Uint8Array>([
  [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")],
]));
const hash = (data: string | Buffer) => createHash("sha256").update(data).digest();
const db = new Map<string, Record<string, unknown>>();
let emailVerified = true;
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({
    auth: { getClaims: () => ({ data: { claims: { sub: "test-user", session_id: "test-session", email: "me@example.invalid" } } }) },
    rpc: () => ({ data: !emailVerified ? "email" : db.has("vault_passkeys") ? "authenticate" : "register" }),
  }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from(table: string) {
      let deleting = false;
      return {
        select() { return this; }, eq() { return this; }, gt() { return this; },
        delete() { deleting = true; return this; },
        maybeSingle() {
          const data = db.get(table) ?? null;
          if (deleting) db.delete(table);
          return { data };
        },
        single() { return { data: db.get(table) }; },
        upsert(row: Record<string, unknown>) { db.set(table, row); return {}; },
        insert(row: Record<string, unknown>) { db.set(table, row); return {}; },
        update(row: Record<string, unknown>) { db.set(table, { ...db.get(table), ...row }); return this; },
      };
    },
  }),
}));
beforeEach(() => {
  db.clear();
  emailVerified = true;
  vi.stubEnv("VAULT_ORIGIN", origin);
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-only");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", origin);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-only");
});
afterEach(() => vi.unstubAllEnvs());

function post(action: string, response?: object) {
  return POST(new Request(origin + "/api/vault/passkey", { method: "POST",
    headers: { origin }, body: JSON.stringify({ action, response }) }));
}
function credential(response: object) {
  const id = keyId.toString("base64url");
  return { id, rawId: id, type: "public-key", response, clientExtensionResults: {} };
}
function clientData(type: string, challenge: string) {
  return Buffer.from(JSON.stringify({ type, challenge, origin }));
}

it("requires email verification before issuing a passkey challenge", async () => {
  emailVerified = false;
  expect((await post("start")).status).toBe(403);
  expect(db.size).toBe(0);
});

it("requires a separate user-verified, signed assertion after registration", async () => {
  const registration = await (await post("start")).json();
  const size = Buffer.alloc(2);
  size.writeUInt16BE(keyId.length);
  const attestation = isoCBOR.encode(new Map<string, string | Uint8Array | Map<string,string>>([
    ["fmt", "none"], ["attStmt", new Map()], ["authData", Buffer.concat([
      hash("vault.example"), Buffer.from([0x45]), Buffer.alloc(4 + 16), size, keyId, coseKey,
    ])],
  ]));
  const registered = await post("finish", credential({
    attestationObject: Buffer.from(attestation).toString("base64url"),
    clientDataJSON: clientData("webauthn.create", registration.options.challenge).toString("base64url"),
  }));
  expect(registered.status).toBe(200);
  expect(db.has("vault_verified_sessions")).toBe(false);
  for (const flags of [0x01, 0x05]) {
    const { options } = await (await post("start")).json();
    const client = clientData("webauthn.get", options.challenge);
    const authenticator = Buffer.concat([hash("vault.example"), Buffer.from([flags, 0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authenticator, hash(client)]), privateKey);
    const assertion = credential({ clientDataJSON: client.toString("base64url"),
      authenticatorData: authenticator.toString("base64url"), signature: signature.toString("base64url") });
    expect((await post("finish", assertion)).status).toBe(flags === 5 ? 200 : 400);
    expect(db.has("vault_verified_sessions")).toBe(flags === 5);
    expect((await post("finish", assertion)).status).toBe(409);
  }
});
