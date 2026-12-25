/**
 * Typo-tolerant search fallback — TypeScript port of
 * `UDX/src-tauri/src/parser/fuzzy.rs` (minus the Rust HTTP client).
 */
import { getTvCoreHttp } from "./httpClient";

const NOISE_WORDS = new Set([
  "фільми", "фільм", "фильмы", "фильм", "серіали", "серіал", "сериалы", "сериал",
  "дивитись", "дивитися", "смотреть", "онлайн", "актори", "хронологія", "мультфільм",
  "аніме", "кіно", "кино", "юа", "по", "черзі",
]);

const APOSTROPHES = new Set(["'", "’", "ʼ", "-"]);

function charLen(s: string): number {
  return Array.from(s).length;
}

export function levenshtein(a: string, b: string): number {
  const aChars = Array.from(a);
  const bChars = Array.from(b);
  const m = aChars.length;
  const n = bChars.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array<number>(n + 1);

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = aChars[i - 1] !== bChars[j - 1] ? 1 : 0;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

export function collapseConsecutiveDups(input: string): string | null {
  let out = "";
  let prev: string | null = null;
  let changed = false;
  for (const ch of input.trim()) {
    const low = ch.toLowerCase();
    if (prev === low) {
      changed = true;
      continue;
    }
    prev = low;
    out += ch;
  }
  return changed && charLen(out) >= 2 ? out : null;
}

function trimToken(w: string): string {
  let start = 0;
  let end = w.length;
  const isEdge = (ch: string) =>
    !/[a-zA-Z0-9\u00C0-\u024F\u0400-\u04FF]/.test(ch) && !APOSTROPHES.has(ch);
  while (start < end && isEdge(w[start])) start++;
  while (end > start && isEdge(w[end - 1])) end--;
  return w.slice(start, end);
}

export function cleanSuggestion(raw: string): string {
  return (raw || "")
    .split(/\s+/)
    .map(trimToken)
    .filter((w) => w && !NOISE_WORDS.has(w.toLowerCase()))
    .join(" ");
}

function normCmp(s: string): string {
  return (s || "").trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

export function isPlausibleCorrection(orig: string, cand: string): boolean {
  const o = normCmp(orig);
  const c = normCmp(cand);
  if (charLen(c) < 2 || !o || o === c) return false;

  const oLen = charLen(o);
  const cLen = charLen(c);
  const dist = levenshtein(o, c);
  const maxDist = Math.max(Math.floor(oLen / 3), 2);

  if (dist <= maxDist) return true;

  const oPrefix = Array.from(o).slice(0, Math.min(4, oLen)).join("");
  const cPrefix = Array.from(c).slice(0, Math.min(4, cLen)).join("");
  return Boolean(oPrefix) && oPrefix === cPrefix && dist <= 3;
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 2500): Promise<Response> {
  if (typeof AbortController === "undefined") return fetch(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function googleSuggest(query: string): Promise<string[]> {
  const url = `https://suggestqueries.google.com/complete/search?client=firefox&hl=uk&q=${encodeURIComponent(query)}`;
  try {
    let val: unknown[];
    try {
      const http = getTvCoreHttp();
      const res = await http.request({ url, method: "GET", timeoutMs: 2500 });
      if (!res.ok) return [];
      val = JSON.parse(res.text) as unknown[];
    } catch (adapterErr) {
      if (adapterErr instanceof Error && adapterErr.message.includes("not initialized")) {
        const res = await fetchJsonWithTimeout(url, 2500);
        if (!res.ok) return [];
        val = (await res.json()) as unknown[];
      } else {
        throw adapterErr;
      }
    }
    const list = Array.isArray(val[1]) ? (val[1] as unknown[]) : [];
    return list.filter((x): x is string => typeof x === "string").slice(0, 5);
  } catch {
    return [];
  }
}

async function wikipediaSuggest(query: string): Promise<string | null> {
  try {
    const url = `https://uk.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srinfo=suggestion&format=json&srlimit=1&origin=*`;
    const res = await fetchJsonWithTimeout(url, 2500);
    if (!res.ok) return null;
    const val = (await res.json()) as {
      query?: { searchinfo?: { suggestion?: string } };
    };
    return val.query?.searchinfo?.suggestion ?? null;
  } catch {
    return null;
  }
}

export async function suggestTypoCorrections(
  query: string,
  tmdbSuggest: (q: string) => Promise<string[]>
): Promise<string[]> {
  const trimmed = query.trim();
  if (charLen(trimmed) < 3) return [];

  const work = Promise.all([
    googleSuggest(`${trimmed} фільм`),
    googleSuggest(trimmed),
    wikipediaSuggest(trimmed),
    tmdbSuggest(trimmed).catch(() => [] as string[]),
  ]);

  const [gsFilm, gsRaw, wiki, tmdbTitles] = await withTimeout(
    work,
    2500,
    [[] as string[], [] as string[], null, [] as string[]] as [
      string[],
      string[],
      string | null,
      string[],
    ]
  );

  const rawCandidates: string[] = [...gsFilm, ...gsRaw];
  if (wiki) rawCandidates.push(wiki);
  rawCandidates.push(...tmdbTitles);
  const collapsed = collapseConsecutiveDups(trimmed);
  if (collapsed) rawCandidates.push(collapsed);

  const origNorm = normCmp(trimmed);
  const seen = new Set<string>();
  const scored: { dist: number; text: string }[] = [];

  for (const candRaw of rawCandidates) {
    const cleaned = cleanSuggestion(candRaw);
    const key = normCmp(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (isPlausibleCorrection(origNorm, key)) {
      scored.push({ dist: levenshtein(origNorm, key), text: cleaned });
    }
  }

  scored.sort((a, b) => a.dist - b.dist);
  return scored.slice(0, 2).map((s) => s.text);
}
