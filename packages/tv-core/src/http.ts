import { isAnubisHtml, isCloudflareChallenge, solveAnubisChallenge } from "./anubis";
import { getTvCoreHttp } from "./httpClient";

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

function withReferer(url: string, referer?: string): Record<string, string> {
  const http = getTvCoreHttp();
  const headers: Record<string, string> = {
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  };
  const ref = referer || originReferer(url);
  if (ref) {
    if (http.supportsCustomHeaders) {
      headers.Referer = ref;
    } else {
      headers["X-RDX-Referer"] = ref;
    }
  }
  return headers;
}

/** GET a page, transparently solving Anubis challenges (2 attempts). */
export async function fetchHtml(
  url: string,
  referer?: string,
  extraHeaders?: Record<string, string>
): Promise<string> {
  const http = getTvCoreHttp();
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await http.request({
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
      if (await solveAnubisChallenge(text, url, http)) continue;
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
  const http = getTvCoreHttp();
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = withReferer(url, referer);
    headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
    headers["X-Requested-With"] = "XMLHttpRequest";

    const res = await http.request({
      url,
      method: "POST",
      headers,
      body,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const text = res.text;
    if (isAnubisHtml(text)) {
      if (await solveAnubisChallenge(text, url, http)) continue;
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
