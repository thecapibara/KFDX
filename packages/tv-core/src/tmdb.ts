import type { MediaCard } from "./types";

export interface TmdbMatch {
  id: number;
  mediaType: "movie" | "tv";
  backdropUrl: string | null;
}

export interface TmdbRecommendationCandidate {
  title: string;
  origTitle?: string;
  year?: string;
}

const TMDB_API_KEY = "4e44d9029b1270a757cddc766a1bcb63";
const TMDB_TIMEOUT_MS = 6000;
const TMDB_CACHE_MAX = 100;
const matchCache = new Map<string, TmdbMatch | null>();

function getCachedMatch(key: string): TmdbMatch | null | undefined {
  if (!matchCache.has(key)) return undefined;
  const val = matchCache.get(key) ?? null;
  matchCache.delete(key);
  matchCache.set(key, val);
  return val;
}

function setCachedMatch(key: string, val: TmdbMatch | null): void {
  if (matchCache.has(key)) matchCache.delete(key);
  else if (matchCache.size >= TMDB_CACHE_MAX) {
    const oldest = matchCache.keys().next().value;
    if (oldest !== undefined) matchCache.delete(oldest);
  }
  matchCache.set(key, val);
}

function preferredBackdropSize(): "w780" | "w1280" {
  try {
    if (
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("rdx-low-gpu")
    ) {
      return "w780";
    }
  } catch {}
  return "w1280";
}

async function fetchWithTimeout(url: string, timeoutMs = TMDB_TIMEOUT_MS): Promise<Response> {
  if (typeof AbortController === "undefined") {
    return fetch(url);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9а-яёіїєґ]+/gi, " ")
    .trim();
}

export async function resolveTmdbMatch(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: "movie" | "tv"
): Promise<TmdbMatch | null> {
  const size = preferredBackdropSize();
  const cacheKey = `${size}|${mediaType || ""}|${year || ""}|${origTitle || ""}|${title}`;
  const cached = getCachedMatch(cacheKey);
  if (cached !== undefined) return cached;

  const candidates: Array<{ query: string; hasCyrillic: boolean }> = [];
  const seenQ = new Set<string>();
  const addCandidate = (q: string) => {
    const clean = q.replace("(все сезоны)", "").replace("(сериал)", "").trim();
    if (!clean || seenQ.has(clean)) return;
    seenQ.add(clean);
    const hasCyrillic = /[а-яА-ЯёЁіІїЇєЄґҐ]/.test(clean);
    candidates.push({ query: clean, hasCyrillic });
  };

  if (origTitle) {
    for (const p of origTitle.split("/")) addCandidate(p);
  }
  for (const p of title.split("/")) addCandidate(p);

  const expectedYear = year ? parseInt(year.slice(0, 4), 10) : NaN;
  const searchTypes: Array<"movie" | "tv"> = mediaType ? [mediaType] : ["movie", "tv"];
  let best: (TmdbMatch & { score: number }) | null = null;

  for (const cand of candidates) {
    for (const st of searchTypes) {
      for (const lang of ["uk-UA", "ru-RU"]) {
        try {
          const yearParam =
            !Number.isNaN(expectedYear)
              ? st === "movie"
                ? `&year=${expectedYear}`
                : `&first_air_date_year=${expectedYear}`
              : "";
          const res = await fetchWithTimeout(
            `https://api.themoviedb.org/3/search/${st}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(cand.query)}&include_adult=false&language=${lang}${yearParam}`
          );
          if (!res.ok) continue;
          const data = (await res.json()) as {
            results?: Array<{
              id: number;
              title?: string;
              name?: string;
              original_title?: string;
              original_name?: string;
              backdrop_path?: string;
              original_language?: string;
              vote_count?: number;
              popularity?: number;
              release_date?: string;
              first_air_date?: string;
            }>;
          };

          const qNorm = normTitle(cand.query);
          for (const item of data.results || []) {
            if (!item.backdrop_path) continue;
            const origLang = item.original_language || "";

            let score = (item.vote_count || 0) * 2 + (item.popularity || 0);
            if (mediaType && st === mediaType) score += 20000;
            if (cand.hasCyrillic && ["ru", "uk", "be"].includes(origLang)) score += 2000;

            const itemTitles = [item.title, item.name, item.original_title, item.original_name]
              .filter((t): t is string => Boolean(t))
              .map(normTitle)
              .filter(Boolean);
            if (qNorm && itemTitles.includes(qNorm)) {
              score += 80000;
            } else if (
              qNorm &&
              itemTitles.some((t) => t.startsWith(qNorm + " ") || qNorm.startsWith(t + " "))
            ) {
              score += 15000;
            } else if (qNorm && itemTitles.length > 0) {
              score -= 15000;
            }

            if (!Number.isNaN(expectedYear)) {
              const rel = item.release_date || item.first_air_date || "";
              const iy = parseInt(rel.slice(0, 4), 10);
              if (!Number.isNaN(iy)) {
                const diff = Math.abs(iy - expectedYear);
                if (diff === 0) score += 100000;
                else if (diff === 1) score += 40000;
                else score -= 50000;
              }
            }

            const backdropUrl = `https://image.tmdb.org/t/p/${size}${item.backdrop_path}`;
            if (!best || score > best.score) {
              best = { score, id: item.id, mediaType: st, backdropUrl };
            }
          }

          if (best && best.score >= (!Number.isNaN(expectedYear) ? 180000 : 95000)) {
            const found = { id: best.id, mediaType: best.mediaType, backdropUrl: best.backdropUrl };
            setCachedMatch(cacheKey, found);
            return found;
          }
        } catch {}
      }
    }
  }

  const finalMatch = best
    ? { id: best.id, mediaType: best.mediaType, backdropUrl: best.backdropUrl }
    : null;
  setCachedMatch(cacheKey, finalMatch);
  return finalMatch;
}

export async function getTmdbBackdrop(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: "movie" | "tv"
): Promise<string | null> {
  const match = await resolveTmdbMatch(title, origTitle, year, mediaType);
  return match?.backdropUrl || null;
}

export async function fetchTmdbRecommendationCandidates(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: "movie" | "tv",
  limit = 10
): Promise<TmdbRecommendationCandidate[]> {
  const match = await resolveTmdbMatch(title, origTitle, year, mediaType);
  if (!match) return [];

  const recs: TmdbRecommendationCandidate[] = [];
  const seen = new Set<string>();

  for (const endpoint of ["recommendations", "similar"]) {
    for (const lang of ["uk-UA", "ru-RU"]) {
      if (recs.length >= limit) break;
      try {
        const res = await fetchWithTimeout(
          `https://api.themoviedb.org/3/${match.mediaType}/${match.id}/${endpoint}?api_key=${TMDB_API_KEY}&language=${lang}&page=1`
        );
        if (!res.ok) continue;
        const data = (await res.json()) as {
          results?: Array<{
            title?: string;
            name?: string;
            original_title?: string;
            original_name?: string;
            release_date?: string;
            first_air_date?: string;
          }>;
        };
        for (const item of data.results || []) {
          const t = (item.title || item.name || "").trim();
          if (!t || seen.has(t.toLowerCase())) continue;
          seen.add(t.toLowerCase());
          const orig = (item.original_title || item.original_name || "").trim() || undefined;
          const y = (item.release_date || item.first_air_date || "").slice(0, 4) || undefined;
          recs.push({ title: t, origTitle: orig, year: y });
          if (recs.length >= limit) break;
        }
      } catch {}
    }
    if (recs.length >= limit) break;
  }

  return recs;
}

export const getBackdrop = getTmdbBackdrop;

/** Title suggestions from TMDB for the fuzzy typo-correction pass. */
export async function suggestTitlesForQuery(query: string): Promise<string[]> {
  try {
    const res = await fetchWithTimeout(
      `https://api.themoviedb.org/3/search/multi?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(query)}&include_adult=false&language=uk-UA`
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{ title?: string; name?: string }>;
    };
    return (data.results || [])
      .map((r) => (r.title || r.name || "").trim())
      .filter(Boolean)
      .slice(0, 5);
  } catch {
    return [];
  }
}

export async function getTmdbRecommendations(
  title: string,
  origTitle: string | undefined,
  year: string | undefined,
  mediaType: "movie" | "tv" | undefined,
  excludeId: string | undefined,
  search: (q: string) => Promise<MediaCard[]>,
  options?: { limit?: number; concurrency?: number; delayMs?: number; isCancelled?: () => boolean }
): Promise<MediaCard[]> {
  const recs = await fetchTmdbRecommendationCandidates(title, origTitle, year, mediaType, 10);
  if (recs.length === 0) return [];

  const limit = options?.limit ?? 5;
  const concurrency = Math.max(1, options?.concurrency ?? 1);
  const delayMs = options?.delayMs ?? 200;

  const limited = recs.slice(0, limit);
  const settled: (MediaCard | null)[] = new Array(limited.length).fill(null);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(concurrency, limited.length) }, async () => {
    while (nextIdx < limited.length) {
      if (options?.isCancelled?.()) break;
      const idx = nextIdx++;
      const rec = limited[idx];
      if (idx > 0 && delayMs > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
        if (options?.isCancelled?.()) break;
      }
      let results = await search(rec.title).catch(() => []);
      if (options?.isCancelled?.()) break;
      if (results.length === 0 && rec.origTitle) {
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
          if (options?.isCancelled?.()) break;
        }
        results = await search(rec.origTitle).catch(() => []);
      }
      settled[idx] =
        results.find((card) => {
          if (excludeId && card.id === excludeId) return false;
          if (mediaType) {
            const isSeries =
              card.entity_type.toLowerCase().includes("сериал") ||
              card.entity_type.toLowerCase().includes("серіал") ||
              card.url.includes("/series/");
            if (mediaType === "tv" && !isSeries) return false;
            if (mediaType === "movie" && isSeries) return false;
          }
          if (rec.year && card.misc_info.includes(rec.year)) return true;
          return true;
        }) || null;
    }
  });
  await Promise.all(workers);

  const out: MediaCard[] = [];
  const usedIds = new Set<string>();
  for (const c of settled) {
    if (c && !usedIds.has(c.id)) {
      usedIds.add(c.id);
      out.push(c);
    }
  }
  return out;
}
