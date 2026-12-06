/**
 * UASerials crypto helpers — TypeScript port of the primitives in
 * `UDX/src-tauri/src/parser/uaserials.rs`.
 *
 * - `decryptPlayerTag`: PBKDF2-HMAC-SHA512 (999 iters) + AES-256-CBC via Web Crypto.
 * - `decodeTortugaString`: TortugaCore `btoa(seed + xor_stream)` decoder.
 */

const TAG_PASSPHRASE = "297796CCB81D255125";
const PBKDF2_ITERATIONS = 999;

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length % 2 !== 0) throw new Error("Invalid hex");
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const clean = b64.replace(/\s+/g, "");
  const pad = clean.length % 4;
  const padded = pad ? clean + "=".repeat(4 - pad) : clean;
  const bin = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

interface EncryptedTag {
  ciphertext: string;
  iv: string;
  salt: string;
}

/** Decrypts a `<player-control data-tagN="...">` JSON blob. Returns null on failure. */
export async function decryptPlayerTag(rawJson: string): Promise<string | null> {
  try {
    const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
    if (!subtle) return null;

    const tag = JSON.parse(rawJson.trim()) as EncryptedTag;
    const salt = hexToBytes(tag.salt.trim());
    const iv = hexToBytes(tag.iv.trim());
    const ciphertext = base64ToBytes(tag.ciphertext.trim());

    const enc = new TextEncoder();
    const keyMaterial = await subtle.importKey(
      "raw",
      enc.encode(TAG_PASSPHRASE),
      "PBKDF2",
      false,
      ["deriveBits"]
    );
    const bits = await subtle.deriveBits(
      { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-512" },
      keyMaterial,
      256
    );
    const key = await subtle.importKey("raw", bits, { name: "AES-CBC" }, false, ["decrypt"]);
    const plain = await subtle.decrypt({ name: "AES-CBC", iv }, key, ciphertext);
    return new TextDecoder("utf-8").decode(plain).replace(/\\/g, "");
  } catch {
    return null;
  }
}

/** Decodes a TortugaCore obfuscated string (`btoa(seed_byte + xor_stream) + "=="`). */
export function decodeTortugaString(encoded: string): string | null {
  const trimmed = (encoded || "").trim();
  if (!trimmed) return null;

  const stripped = trimmed.endsWith("==") ? trimmed.slice(0, -2) : trimmed;
  let raw: Uint8Array;
  try {
    raw = base64ToBytes(stripped);
  } catch {
    try {
      raw = base64ToBytes(stripped.replace(/=+$/, ""));
    } catch {
      return null;
    }
  }

  if (raw.length < 2) return null;
  const seed = raw[0];
  const out = new Uint8Array(raw.length - 1);
  for (let idx = 0; idx < out.length; idx++) {
    const k = (seed + 7 * (idx % 256) + 13) & 0xff;
    out[idx] = raw[idx + 1] ^ k;
  }
  return new TextDecoder("utf-8").decode(out);
}
