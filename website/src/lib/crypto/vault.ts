import type { MacUsage } from "../usage";
import { asBuffer, base64ToBytes, bytesToBase64, zero } from "./bytes";

/**
 * Web vault crypto.
 *
 * The passphrase is stretched with PBKDF2-SHA-256 (600,000 iterations, OWASP 2023)
 * and the vault JSON is sealed with AES-256-GCM. A fresh 12-byte IV is used on
 * every save. Only ciphertext, salt, and these KDF parameters are stored.
 *
 * PBKDF2 is used instead of Argon2id because it is built into WebCrypto: the
 * /vault page ships no WASM and needs no extra crypto dependency. Argon2id
 * would be more memory-hard, and would also need `wasm-unsafe-eval` in the CSP.
 */

export const VAULT_VERSION = 1;
export const VAULT_KDF_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 12;

export type KdfParams = {
  name: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
};

export type KeyCheckState =
  | "unchecked"
  | "valid"
  | "invalid"
  | "no_credits"
  | "rate_limited"
  | "error"
  | "unverifiable";

/** Stored inside the encrypted blob. Never includes the key. */
export type KeyStatus = {
  state: KeyCheckState;
  checkedAt: string | null;
  httpStatus: number | null;
  message: string;
};

export type VaultEntry = {
  id: string;
  provider: string;
  label: string;
  secret: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  status?: KeyStatus;
};

export type ChainItem = { keyId: string; model: string };

export type UsageEvent = {
  id: string;
  at: string;
  keyId: string;
  keyName: string;
  provider: string;
  model: string;
  agent: string;
  tokensIn: number;
  tokensOut: number;
  cost: number;
  ok: boolean;
};

export type AuditEvent = {
  state?: KeyStatus["state"];
  id: string;
  at: string;
  event: string;
  provider?: string;
  keyName?: string;
  agent?: string;
  ok: boolean;
  reason?: string;
};

export type MonitorReport = {
  id: string;
  finishedAt: string;
  agent: string;
  ok: boolean;
  output: string;
};

export type SpendCaps = {
  dailyUsd: number;
  monthlyUsd: number;
  warnAtPct: number;
  action: "fallback" | "block";
};

export type VaultDocument = {
  entries: VaultEntry[];
  universalKey?: string;
  spreadLoad?: boolean;
  chain?: ChainItem[];
  secretAccess?: "ask" | "off" | "on";
  usage?: UsageEvent[];
  macUsage?: MacUsage;
  auditLog?: AuditEvent[];
  caps?: SpendCaps;
  monitorIntervalMin?: number;
  monitorAgent?: string;
  reports?: MonitorReport[];
};

export type SealedVault = {
  ciphertext: string;
  kdf_salt: string;
  kdf_params: KdfParams;
  version: number;
};

export const DEFAULT_KDF: KdfParams = {
  name: "PBKDF2",
  hash: "SHA-256",
  iterations: VAULT_KDF_ITERATIONS,
};

export class VaultCryptoError extends Error {
  readonly reason: "decrypt" | "format";

  constructor(reason: "decrypt" | "format", message: string) {
    super(message);
    this.name = "VaultCryptoError";
    this.reason = reason;
  }
}

function paramsOrThrow(params: KdfParams): KdfParams {
  if (params?.name !== "PBKDF2" || params.hash !== "SHA-256") {
    throw new VaultCryptoError("format", "This vault uses an unsupported key derivation.");
  }
  if (!Number.isInteger(params.iterations) || params.iterations < VAULT_KDF_ITERATIONS) {
    throw new VaultCryptoError("format", "This vault uses an unsupported key derivation.");
  }
  return params;
}

async function importPassphrase(passphrase: string): Promise<{ key: CryptoKey; raw: Uint8Array }> {
  const raw = new TextEncoder().encode(passphrase);
  const key = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveBits"]);
  return { key, raw };
}

export async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  params: KdfParams,
): Promise<CryptoKey> {
  const checked = paramsOrThrow(params);
  const { key: baseKey, raw } = await importPassphrase(passphrase);
  try {
    const bits = new Uint8Array(
      await crypto.subtle.deriveBits(
        { name: "PBKDF2", hash: "SHA-256", salt: asBuffer(salt), iterations: checked.iterations },
        baseKey,
        256,
      ),
    );
    try {
      return await crypto.subtle.importKey("raw", bits, { name: "AES-GCM" }, false, [
        "encrypt",
        "decrypt",
      ]);
    } finally {
      zero(bits);
    }
  } finally {
    zero(raw);
  }
}

/** Encrypt vault JSON with an existing AES key. The IV is random and prefixed to the ciphertext. */
export async function sealWithKey(document: VaultDocument, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(document));
  try {
    const sealed = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv: asBuffer(iv) }, key, asBuffer(plaintext)),
    );
    const packed = new Uint8Array(iv.length + sealed.length);
    packed.set(iv, 0);
    packed.set(sealed, iv.length);
    return bytesToBase64(packed);
  } finally {
    zero(plaintext);
  }
}

export async function openWithKey(ciphertext: string, key: CryptoKey): Promise<VaultDocument> {
  const packed = base64ToBytes(ciphertext);
  if (packed.length < 12 + 16) {
    throw new VaultCryptoError("format", "The stored vault is incomplete.");
  }
  const iv = packed.subarray(0, 12);
  const sealed = packed.subarray(12);
  let plaintext: Uint8Array;
  try {
    plaintext = new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: asBuffer(iv) }, key, asBuffer(sealed)),
    );
  } catch {
    throw new VaultCryptoError("decrypt", "Wrong passphrase, or the vault was tampered with.");
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as VaultDocument;
    if (!parsed || !Array.isArray(parsed.entries)) {
      throw new VaultCryptoError("format", "The vault opened, but the contents were not a key list.");
    }
    return parsed;
  } catch (error) {
    if (error instanceof VaultCryptoError) throw error;
    throw new VaultCryptoError("format", "The vault opened, but the contents were not a key list.");
  } finally {
    zero(plaintext);
  }
}

export async function sealVault(document: VaultDocument, passphrase: string): Promise<SealedVault> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveAesKey(passphrase, salt, DEFAULT_KDF);
  const ciphertext = await sealWithKey(document, key);
  return {
    ciphertext,
    kdf_salt: bytesToBase64(salt),
    kdf_params: { ...DEFAULT_KDF },
    version: VAULT_VERSION,
  };
}

export async function openVault(
  sealed: Pick<SealedVault, "ciphertext" | "kdf_salt" | "kdf_params" | "version">,
  passphrase: string,
): Promise<{ document: VaultDocument; key: CryptoKey; salt: Uint8Array }> {
  if (sealed.version !== VAULT_VERSION) {
    throw new VaultCryptoError("format", "This vault uses an unsupported version.");
  }
  const params = paramsOrThrow(sealed.kdf_params);
  const salt = base64ToBytes(sealed.kdf_salt);
  if (salt.length < 16) {
    throw new VaultCryptoError("format", "The stored vault is incomplete.");
  }
  const key = await deriveAesKey(passphrase, salt, params);
  const document = await openWithKey(sealed.ciphertext, key);
  return { document, key, salt };
}
