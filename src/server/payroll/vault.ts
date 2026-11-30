import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { fail } from "../errors";

export type DataKeys = { active: string; keys: ReadonlyMap<string, Buffer> };

const VERSION = 1;

/** Parses "keyId:base64key[,keyId:base64key]". The first key encrypts; every key decrypts. */
export function parseDataKeys(raw: string): DataKeys {
  const keys = new Map<string, Buffer>();
  const entries = raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  for (const entry of entries) {
    const [id, b64] = entry.split(":");
    const key = b64 ? Buffer.from(b64, "base64") : Buffer.alloc(0);
    if (!id || !/^[A-Za-z0-9_-]{1,32}$/.test(id) || key.length !== 32) {
      throw new Error("PAYROLL_DATA_KEYS must be 'keyId:base64' pairs, each key 32 bytes (openssl rand -base64 32)");
    }
    keys.set(id, key);
  }
  if (!entries.length) throw new Error("PAYROLL_DATA_KEYS is empty");
  return { active: entries[0].split(":")[0], keys };
}

/**
 * AES-256-GCM. The context (for example "sss:<userId>") is bound as associated data, so a value
 * copied into another person's row or another field fails to decrypt.
 * Layout: version (1) | keyId length (1) | keyId | iv (12) | tag (16) | ciphertext.
 */
export function seal(keys: DataKeys, plaintext: string, context: string): Buffer {
  const key = keys.keys.get(keys.active)!;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const id = Buffer.from(keys.active);
  return Buffer.concat([Buffer.from([VERSION, id.length]), id, iv, cipher.getAuthTag(), body]);
}

export function open(keys: DataKeys, sealed: Buffer, context: string): string {
  if (sealed.length < 30 || sealed[0] !== VERSION) fail("INTERNAL", "Unreadable protected value.");
  const idLen = sealed[1];
  const id = sealed.subarray(2, 2 + idLen).toString();
  const key = keys.keys.get(id);
  if (!key) fail("INTERNAL", `The key "${id}" that protects this value is no longer configured.`);
  const at = 2 + idLen;
  const iv = sealed.subarray(at, at + 12);
  const tag = sealed.subarray(at + 12, at + 28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(sealed.subarray(at + 28)), decipher.final()]).toString("utf8");
  } catch {
    fail("INTERNAL", "A protected value failed its integrity check.");
  }
}

/** The key id a value was sealed with, for re-encryption after rotation. */
export function sealedKeyId(sealed: Buffer): string {
  return sealed.subarray(2, 2 + sealed[1]).toString();
}
