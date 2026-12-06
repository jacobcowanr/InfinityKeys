import { scryptAsync } from "@noble/hashes/scrypt.js";
import { asBuffer, base64ToBytes, zero } from "./bytes";
import type { VaultEntry } from "./vault";

/**
 * Desktop encrypted export, as written by InfinityKeys.
 *
 * File shape (see the app's exporter): a JSON header with
 * format "infinitykeys-export", version 1, kdf { name: "scrypt", N, r, p, salt },
 * cipher { name: "aes-256-gcm", iv, tag }, and base64 `data`.
 * The key list is AES-256-GCM with the header fields format, version, kdf, and
 * cipher name as additional authenticated data. The password is NFKC-normalized.
 * The Mac app uses scrypt N=2^17, r=8, p=1.
 *
 * Plaintext exports are refused. Cloud credentials and OAuth tokens are not
 * imported: this web vault stores provider keys only.
 */

export const EXPORT_FORMAT = "infinitykeys-export";
export const EXPORT_VERSION = 1;

export type ImportedKey = {
  provider: string;
  label: string;
  secret: string;
  notes: string;
};

export type DesktopImport = {
  keys: ImportedKey[];
  skippedCredentials: number;
};

type ExportHeader = {
  format?: string;
  version?: number;
  encrypted?: boolean;
  kdf?: { name?: string; N?: number; r?: number; p?: number; salt?: string };
  cipher?: { name?: string; iv?: string; tag?: string };
  data?: string;
  keys?: Array<Record<string, unknown>>;
  credentials?: unknown[];
  oauthTokens?: unknown[];
};

function aadBytes(header: ExportHeader): Uint8Array {
  const json = JSON.stringify({
    format: header.format,
    version: header.version,
    kdf: header.kdf,
    cipher: { name: header.cipher?.name },
  });
  return new TextEncoder().encode(json);
}

export async function decryptDesktopExport(text: string, password: string): Promise<DesktopImport> {
  let header: ExportHeader;
  try {
    header = JSON.parse(text) as ExportHeader;
  } catch {
    throw new Error("That is not an InfinityKeys export file.");
  }
  if (header.format !== EXPORT_FORMAT || header.version !== EXPORT_VERSION) {
    throw new Error("That is not an InfinityKeys export file.");
  }
  if (!header.encrypted) {
    throw new Error("This file is a plain export. Use an encrypted InfinityKeys export.");
  }
  const kdf = header.kdf;
  const cipher = header.cipher;
  if (kdf?.name !== "scrypt" || cipher?.name !== "aes-256-gcm") {
    throw new Error("Unsupported export encryption.");
  }
  const N = Number(kdf.N);
  const r = Number(kdf.r);
  const p = Number(kdf.p);
  // Same bounds the Mac app accepts, except N is capped at 2^17 (the app's own
  // setting). Larger costs would lock the browser tab for a long time.
  if (!(N >= 2 ** 14 && N <= 2 ** 17 && r >= 1 && r <= 16 && p >= 1 && p <= 4)) {
    throw new Error("Unsupported export encryption settings.");
  }
  if (!kdf.salt || !cipher.iv || !cipher.tag || !header.data) {
    throw new Error("That export file is incomplete.");
  }

  const passwordBytes = new TextEncoder().encode(String(password).normalize("NFKC"));
  const salt = base64ToBytes(kdf.salt);
  let derived: Uint8Array | null = null;
  try {
    derived = await scryptAsync(passwordBytes, salt, {
      N,
      r,
      p,
      dkLen: 32,
      maxmem: 256 * 1024 * 1024,
    });
    const aesKey = await crypto.subtle.importKey("raw", asBuffer(derived), { name: "AES-GCM" }, false, [
      "decrypt",
    ]);
    const iv = base64ToBytes(cipher.iv);
    const body = base64ToBytes(header.data);
    const tag = base64ToBytes(cipher.tag);
    const sealed = new Uint8Array(body.length + tag.length);
    sealed.set(body, 0);
    sealed.set(tag, body.length);
    let plaintext: Uint8Array;
    try {
      plaintext = new Uint8Array(
        await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: asBuffer(iv), additionalData: asBuffer(aadBytes(header)) },
          aesKey,
          asBuffer(sealed),
        ),
      );
    } catch {
      throw new Error("Wrong export password, or the file is damaged.");
    }
    try {
      const inner = JSON.parse(new TextDecoder().decode(plaintext)) as {
        keys?: Array<Record<string, unknown>>;
        credentials?: unknown[];
        oauthTokens?: unknown[];
      };
      const keys: ImportedKey[] = [];
      for (const key of inner.keys ?? []) {
        const secret = String(key.value ?? "");
        if (!secret) continue;
        keys.push({
          provider: String(key.provider || "custom"),
          label: String(key.label || key.name || key.provider || "Key"),
          secret,
          notes: String(key.note || ""),
        });
      }
      const skippedCredentials = (inner.credentials?.length ?? 0) + (inner.oauthTokens?.length ?? 0);
      return { keys, skippedCredentials };
    } finally {
      zero(plaintext);
    }
  } finally {
    zero(passwordBytes);
    if (derived) zero(derived);
  }
}

export function toVaultEntries(keys: ImportedKey[], now = new Date().toISOString()): VaultEntry[] {
  return keys.map((key) => ({
    id: crypto.randomUUID(),
    provider: key.provider,
    label: key.label,
    secret: key.secret,
    notes: key.notes,
    createdAt: now,
    updatedAt: now,
  }));
}
