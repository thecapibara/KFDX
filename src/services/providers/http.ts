/**
 * Shared HTTP layer for UDX-TV provider parsers.
 *
 * Routes every request through `platform.http`, so the same code works on:
 * - Android TV: native Kotlin OkHttp (DoH, CookieJar, custom Referer/UA)
 * - LG webOS: local Node.js webos-service (DoH, CookieJar)
 * - Samsung Tizen / Web: direct fetch (`<access origin="*">`)
 *
 * Handles Anubis proof-of-work challenges in pure TypeScript.
 */
import { platform } from "../../platform";

const FETCH_TIMEOUT_MS = 12_000;

export function resolveUrl(href: string, baseUrl: string): string {
  const trimmed = (href || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return `${baseUrl.replace(/\/+$/, "")}/${trimmed.replace(/^\/+/, "")}`;
}

export function cleanTag(raw: string): string {
  return raw.replace(/<[^>]*>/g, "").trim();
}

function originReferer(targetUrl: string): string {
  try {
    return `${new URL(targetUrl).origin}/`;
  } catch {
    return "";
  }
}

export function isAnubisHtml(html: string): boolean {
  return (
    html.includes("anubis_challenge") ||
    html.includes("/.within.website/x/cmd/anubis/") ||
    html.includes("Проверяем, что вы не бот")
  );
}

export function isCloudflareChallenge(html: string, status: number): boolean {
  return (
    (status === 403 || status === 503) &&
    (html.includes("cf-browser-verification") ||
      html.includes("challenge-platform") ||
      html.includes("Just a moment..."))
  );
}

// Pure-JS SHA-256 fallback for environments where crypto.subtle is unavailable (e.g. file:// on Tizen)
function sha256PureJs(ascii: string): string {
  const utf8 = unescape(encodeURIComponent(ascii));
  const words: number[] = [];
  for (let i = 0; i < utf8.length; i++) {
    words[i >> 2] |= utf8.charCodeAt(i) << (24 - (i % 4) * 8);
  }
  const bitLen = utf8.length * 8;
  words[bitLen >> 5] |= 0x80 << (24 - (bitLen % 32));
  words[(((bitLen + 64) >> 9) << 4) + 15] = bitLen;

  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array<number>(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));

  for (let j = 0; j < words.length; j += 16) {
    for (let i = 0; i < 16; i++) w[i] = words[j + i] | 0;
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + k[i] + w[i]) | 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }

  return h.map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}

async function sha256Hex(input: string, enc: TextEncoder): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle && typeof crypto.subtle.digest === "function") {
    try {
      const buf = await crypto.subtle.digest("SHA-256", enc.encode(input));
      const bytes = new Uint8Array(buf);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      // Fallback to pure-JS SHA-256 if subtle.digest fails in a non-secure context
    }
  }
  return sha256PureJs(input);
}

async function solveAnubisChallenge(html: string, targetUrl: string): Promise<boolean> {
  if (!isAnubisHtml(html)) return false;
  const m = html.match(/id=["']anubis_challenge["'][^>]*>([\s\S]*?)<\/script>/);
  if (!m?.[1]) return false;

  try {
    const payload = JSON.parse(m[1].trim()) as {
      rules?: { algorithm?: string; difficulty?: number };
      challenge?: { id?: string; randomData?: string; difficulty?: number };
    };
    const ch = payload.challenge;
    if (!ch?.id || !ch?.randomData) return false;
    const alg = payload.rules?.algorithm?.trim().toLowerCase();
    if (alg && alg !== "fast") return false;

    const rawDiff = ch.difficulty ?? payload.rules?.difficulty ?? 2;
    const difficulty = Math.min(6, Math.max(1, rawDiff));
    const prefix = "0".repeat(difficulty);
    const enc = new TextEncoder();
    const start = performance.now();
    const MAX_POW_MS = 3500;
    let nonce = 0;
    let hashHex = "";
    let solved = false;

    while (nonce < 2_000_000) {
      if ((nonce & 511) === 511) {
        if (performance.now() - start > MAX_POW_MS) break;
        // Yield to the UI thread so weak ARMv7 Smart TVs never freeze/ANR during PoW
        await new Promise<void>((r) => setTimeout(r, 0));
      }
      hashHex = await sha256Hex(`${ch.randomData}${nonce}`, enc);
      if (hashHex.startsWith(prefix)) {
        solved = true;
        break;
      }
      nonce++;
    }
    if (!solved) return false;

    const parsed = new URL(targetUrl);
    const redir = `${parsed.pathname || "/"}${parsed.search || ""}`;
    const elapsed = Math.max(120, Math.min(30_000, Math.round(performance.now() - start)));
    const passUrl = `${parsed.origin}/.within.website/x/cmd/anubis/api/pass-challenge?id=${encodeURIComponent(ch.id)}&response=${hashHex}&nonce=${nonce}&redir=${encodeURIComponent(redir)}&elapsedTime=${elapsed}`;
    const passRes = await platform.http.request({ url: passUrl, method: "GET" });
    return passRes.ok || passRes.status === 302 || passRes.status === 301;
  } catch {
    return false;
  }
}

function withReferer(url: string, referer?: string): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };
  if (platform.http.supportsCustomHeaders) {
    const ref = referer || originReferer(url);
    if (ref) headers.Referer = ref;
  }
  return headers;
}

/** GET a page, transparently solving Anubis challenges (2 attempts). */
export async function fetchHtml(
  url: string,
  referer?: string,
  extraHeaders?: Record<string, string>
): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await platform.http.request({
      url,
      method: "GET",
      headers: { ...withReferer(url, referer), ...extraHeaders },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const text = res.text;
    if (isCloudflareChallenge(text, res.status)) {
      throw new Error(`Cloudflare challenge on ${url}`);
    }
    if (isAnubisHtml(text)) {
      if (await solveAnubisChallenge(text, url)) continue;
      throw new Error(`Anubis challenge unsolved on ${url}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
    return text;
  }
  throw new Error(`Anubis challenge persisted on ${url}`);
}

/** GET an AJAX endpoint (adds `X-Requested-With`), solving Anubis if needed. */
export async function getAjax(url: string, referer?: string): Promise<string> {
  return fetchHtml(url, referer, {
    "X-Requested-With": "XMLHttpRequest",
    Accept: "application/json, text/javascript, */*; q=0.01",
  });
}

/** POST a form (application/x-www-form-urlencoded), solving Anubis if needed. */
export async function postForm(url: string, body: string, referer?: string): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = withReferer(url, referer);
    headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
    headers["X-Requested-With"] = "XMLHttpRequest";

    const res = await platform.http.request({
      url,
      method: "POST",
      headers,
      body,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const text = res.text;
    if (isAnubisHtml(text)) {
      if (await solveAnubisChallenge(text, url)) continue;
      throw new Error(`Anubis challenge unsolved on ${url}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
    return text;
  }
  throw new Error(`Anubis challenge persisted on ${url}`);
}

/** Parse an HTML string into a DOM document (TV WebViews support DOMParser). */
export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

/** Collapse whitespace and strip bullet characters into a clean single-line string. */
export function normalizeText(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.replace(/\u2022/g, " • ").split(/\s+/).filter(Boolean).join(" ");
}
