/**
 * Pure-TS cryptographic primitives for KFDX Sync.
 *
 * Implements UTF-8, Base64/Base64URL, SHA-256, HMAC-SHA-256, and ChaCha20 (RFC 8439)
 * without relying on `crypto.subtle` (unavailable on HTTP Smart TV WebViews / legacy Tizen).
 */

export const SYNC_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function getRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < length; i++) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

export function utf8Encode(str: string): Uint8Array {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str);
  }
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const low = str.charCodeAt(++i);
      code = 0x10000 + (((code & 0x3ff) << 10) | (low & 0x3ff));
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== "undefined") {
    return new TextDecoder("utf-8").decode(bytes);
  }
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if (b0 < 0xe0) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if (b0 < 0xf0) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)) - 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function bytesToBase64(bytes: Uint8Array): string {
  let out = "";
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 0x3f];
    out += B64_CHARS[(triplet >> 12) & 0x3f];
    out += i + 1 < len ? B64_CHARS[(triplet >> 6) & 0x3f] : "=";
    out += i + 2 < len ? B64_CHARS[triplet & 0x3f] : "=";
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, "");
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === "=" ? -1 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === "=" ? -1 : B64_CHARS.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0) break;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 0x0f) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 0x03) << 6) | c3);
  }
  return new Uint8Array(out);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

// ==================== SHA-256 (FIPS 180-4) ====================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data, 0);
  padded[data.length] = 0x80;

  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  padded[paddedLen - 8] = (hiBits >>> 24) & 0xff;
  padded[paddedLen - 7] = (hiBits >>> 16) & 0xff;
  padded[paddedLen - 6] = (hiBits >>> 8) & 0xff;
  padded[paddedLen - 5] = hiBits & 0xff;
  padded[paddedLen - 4] = (loBits >>> 24) & 0xff;
  padded[paddedLen - 3] = (loBits >>> 16) & 0xff;
  padded[paddedLen - 2] = (loBits >>> 8) & 0xff;
  padded[paddedLen - 1] = loBits & 0xff;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] =
        ((padded[j] << 24) |
          (padded[j + 1] << 16) |
          (padded[j + 2] << 8) |
          padded[j + 3]) >>>
        0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (hs[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (hs[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (hs[i] >>> 8) & 0xff;
    out[i * 4 + 3] = hs[i] & 0xff;
  }
  return out;
}

export function sha256Hex(str: string): string {
  const bytes = sha256Bytes(utf8Encode(str));
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    const h = bytes[i].toString(16);
    hex += h.length === 1 ? `0${h}` : h;
  }
  return hex;
}

// ==================== HMAC-SHA-256 (RFC 2104) ====================

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  let k = key;
  if (k.length > blockSize) {
    k = sha256Bytes(k);
  }
  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const inner = sha256Bytes(concatBytes(ipad, data));
  return sha256Bytes(concatBytes(opad, inner));
}

// ==================== ChaCha20 (RFC 8439) ====================

function rotl(x: number, n: number): number {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

function readU32LE(bytes: Uint8Array, off: number): number {
  return (
    (bytes[off] |
      (bytes[off + 1] << 8) |
      (bytes[off + 2] << 16) |
      (bytes[off + 3] << 24)) >>>
    0
  );
}

function quarterRound(s: Uint32Array, a: number, b: number, c: number, d: number): void {
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl(s[d] ^ s[a], 16);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl(s[b] ^ s[c], 12);
  s[a] = (s[a] + s[b]) >>> 0;
  s[d] = rotl(s[d] ^ s[a], 8);
  s[c] = (s[c] + s[d]) >>> 0;
  s[b] = rotl(s[b] ^ s[c], 7);
}

function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array {
  const init = new Uint32Array(16);
  init[0] = 0x61707865;
  init[1] = 0x3320646e;
  init[2] = 0x79622d32;
  init[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) {
    init[4 + i] = readU32LE(key, i * 4);
  }
  init[12] = counter >>> 0;
  init[13] = readU32LE(nonce, 0);
  init[14] = readU32LE(nonce, 4);
  init[15] = readU32LE(nonce, 8);

  const s = new Uint32Array(init);
  for (let i = 0; i < 10; i++) {
    quarterRound(s, 0, 4, 8, 12);
    quarterRound(s, 1, 5, 9, 13);
    quarterRound(s, 2, 6, 10, 14);
    quarterRound(s, 3, 7, 11, 15);
    quarterRound(s, 0, 5, 10, 15);
    quarterRound(s, 1, 6, 11, 12);
    quarterRound(s, 2, 7, 8, 13);
    quarterRound(s, 3, 4, 9, 14);
  }

  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    const v = (s[i] + init[i]) >>> 0;
    out[i * 4] = v & 0xff;
    out[i * 4 + 1] = (v >>> 8) & 0xff;
    out[i * 4 + 2] = (v >>> 16) & 0xff;
    out[i * 4 + 3] = (v >>> 24) & 0xff;
  }
  return out;
}

export function chacha20Xor(
  key: Uint8Array,
  nonce: Uint8Array,
  counter: number,
  input: Uint8Array
): Uint8Array {
  const out = new Uint8Array(input.length);
  for (let off = 0, blk = 0; off < input.length; off += 64, blk++) {
    const stream = chacha20Block(key, (counter + blk) >>> 0, nonce);
    const end = Math.min(64, input.length - off);
    for (let i = 0; i < end; i++) {
      out[off + i] = input[off + i] ^ stream[i];
    }
  }
  return out;
}

// ==================== Sync Codes & Authenticated Encryption ====================

export type SyncNamespace = "udx" | "rdx";

export function stripSyncCode(raw: string): string {
  return (raw || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

export function generateSyncCode(): string {
  const bytes = getRandomBytes(16);
  let chars = "";
  for (let i = 0; i < 16; i++) {
    chars += SYNC_ALPHABET[bytes[i] % SYNC_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}

export function normalizeSyncCode(raw: string): string {
  const stripped = stripSyncCode(raw).slice(0, 16);
  const groups: string[] = [];
  for (let i = 0; i < stripped.length; i += 4) {
    groups.push(stripped.slice(i, i + 4));
  }
  return groups.join("-");
}

export function isValidSyncCode(raw: string): boolean {
  const stripped = stripSyncCode(raw);
  if (stripped.length !== 16) return false;
  for (let i = 0; i < 16; i++) {
    if (SYNC_ALPHABET.indexOf(stripped[i]) < 0) return false;
  }
  return true;
}

export function deriveRoomId(code: string, namespace: SyncNamespace): string {
  const stripped = stripSyncCode(code);
  return sha256Hex(`kfdx-sync-v1:room:${namespace}:${stripped}`);
}

interface EncryptedEnvelope {
  v: number;
  alg: string;
  n: string;
  c: string;
  t: string;
}

function encryptWithDomain(plaintext: string, encDomain: string, macDomain: string): string {
  const encKey = sha256Bytes(utf8Encode(encDomain));
  const macKey = sha256Bytes(utf8Encode(macDomain));
  const nonce = getRandomBytes(12);
  const ct = chacha20Xor(encKey, nonce, 1, utf8Encode(plaintext));
  const tag = hmacSha256(macKey, concatBytes(nonce, ct));
  const env: EncryptedEnvelope = {
    v: 1,
    alg: "chacha20-hmac-sha256",
    n: bytesToBase64(nonce),
    c: bytesToBase64(ct),
    t: bytesToBase64(tag),
  };
  return JSON.stringify(env);
}

function decryptWithDomain(blob: string, encDomain: string, macDomain: string): string {
  let env: EncryptedEnvelope;
  try {
    env = JSON.parse(blob) as EncryptedEnvelope;
  } catch {
    throw new Error("Невірний код синхронізації або пошкоджені дані");
  }
  if (
    !env ||
    env.v !== 1 ||
    env.alg !== "chacha20-hmac-sha256" ||
    typeof env.n !== "string" ||
    typeof env.c !== "string" ||
    typeof env.t !== "string"
  ) {
    throw new Error("Невірний код синхронізації або пошкоджені дані");
  }
  const nonce = base64ToBytes(env.n);
  const ct = base64ToBytes(env.c);
  const tag = base64ToBytes(env.t);
  if (nonce.length !== 12 || tag.length !== 32) {
    throw new Error("Невірний код синхронізації або пошкоджені дані");
  }
  const macKey = sha256Bytes(utf8Encode(macDomain));
  const expectedTag = hmacSha256(macKey, concatBytes(nonce, ct));
  if (!timingSafeEqual(tag, expectedTag)) {
    throw new Error("Невірний код синхронізації або пошкоджені дані");
  }
  const encKey = sha256Bytes(utf8Encode(encDomain));
  const pt = chacha20Xor(encKey, nonce, 1, ct);
  return utf8Decode(pt);
}

export function encryptSyncBlob(
  plaintextJson: string,
  code: string,
  namespace: SyncNamespace
): string {
  const stripped = stripSyncCode(code);
  return encryptWithDomain(
    plaintextJson,
    `kfdx-sync-v1:enc:${namespace}:${stripped}`,
    `kfdx-sync-v1:mac:${namespace}:${stripped}`
  );
}

export function decryptSyncBlob(blob: string, code: string, namespace: SyncNamespace): string {
  const stripped = stripSyncCode(code);
  return decryptWithDomain(
    blob,
    `kfdx-sync-v1:enc:${namespace}:${stripped}`,
    `kfdx-sync-v1:mac:${namespace}:${stripped}`
  );
}

export function generatePairSecret(): string {
  return bytesToBase64Url(getRandomBytes(16));
}

export function encryptPairingCode(syncCode: string, secret: string): string {
  const key = (secret || "").trim();
  return encryptWithDomain(
    normalizeSyncCode(syncCode),
    `kfdx-sync-v1:pair:enc:${key}`,
    `kfdx-sync-v1:pair:mac:${key}`
  );
}

export function decryptPairingCode(payload: string, secret: string): string {
  const key = (secret || "").trim();
  return decryptWithDomain(
    payload,
    `kfdx-sync-v1:pair:enc:${key}`,
    `kfdx-sync-v1:pair:mac:${key}`
  );
}
