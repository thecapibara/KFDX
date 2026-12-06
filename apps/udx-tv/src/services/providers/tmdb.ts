/**
 * TMDB helper — ported from the RDX-TV scraper's proven backdrop/recommendation
 * logic, decoupled from any specific provider search.
 */
import type { MediaCard } from "../../types";

const TMDB_KEY = "4e44d9029b1270a757cddc766a1bcb63";
const TMDB_API = "https://api.themoviedb.org/3";
const IMG_W1280 = "https://image.tmdb.org/t/p/w1280";

interface TmdbMatch {
  id: number;
  mediaType: "movie" | "tv";
  backdropUrl: string | null;
}

export async function resolveTmdbMatch(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: "movie" | "tv"
): Promise<TmdbMatch | null> {
  const candidates: { query: string; isLatin: boolean }[] = [];
  const seenQ = new Set<string>();
  const addCandidate = (q: string) => {
    const clean = q.replace("(все сезоны)", "").replace("(сериал)", "").trim();
    if (!clean || seenQ.has(clean)) return;
    seenQ.add(clean);
    const isLatin = /[a-zA-Z]/.test(clean) && !/[а-яА-ЯёЁіІїЇєЄґҐ]/.test(clean);
    candidates.push({ query: clean, isLatin });
  };

  if (origTitle) {
    for (const p of origTitle.split("/")) addCandidate(p);
  }
  for (const p of title.split("/")) addCandidate(p);

  const expectedYear = year ? parseInt(year.slice(0, 4), 10) : NaN;
  const searchTypes: ("movie" | "tv")[] = mediaType ? [mediaType] : ["movie", "tv"];
  let best: { score: number; id: number; mediaType: "movie" | "tv"; backdropUrl: string | null } | null =
    null;

  for (const cand of candidates) {
    for (const st of searchTypes) {
      for (const lang of ["uk-UA", "ru-RU"]) {
        try {
          const yearParam = !Number.isNaN(expectedYear)
            ? st === "movie"
              ? `&year=${expectedYear}`
              : `&first_air_date_year=${expectedYear}`
            : "";
          const res = await fetch(
            `${TMDB_API}/search/${st}?api_key=${TMDB_KEY}&query=${encodeURIComponent(cand.query)}&include_adult=false&language=${lang}${yearParam}`
          );
          if (!res.ok) continue;
          const data = (await res.json()) as {
            results?: Array<{
              id: number;
              backdrop_path?: string;
              original_language?: string;
              vote_count?: number;
              popularity?: number;
              release_date?: string;
              first_air_date?: string;
            }>;
          };

          for (const item of data.results || []) {
            if (!item.backdrop_path) continue;
            const origLang = item.original_language || "";

            let score = (item.vote_count || 0) * 2 + (item.popularity || 0);
            if (mediaType && st === mediaType) score += 20000;
            if (!cand.isLatin && ["ru", "uk", "be"].includes(origLang)) score += 5000;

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

            const backdropUrl = `${IMG_W1280}${item.backdrop_path}`;
            if (!best || score > best.score) {
              best = { score, id: item.id, mediaType: st, backdropUrl };
            }
          }

          if (best && best.score >= (!Number.isNaN(expectedYear) ? 100000 : 100)) return best;
        } catch {
          // try next language/candidate
        }
      }
    }
  }

  return best;
}

export async function getBackdrop(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: "movie" | "tv"
): Promise<string | null> {
  const match = await resolveTmdbMatch(title, origTitle, year, mediaType);
  return match?.backdropUrl || null;
}

/** Title suggestions from TMDB for the fuzzy typo-correction pass. */
export async function suggestTitlesForQuery(query: string): Promise<string[]> {
  try {
    const res = await fetch(
      `${TMDB_API}/search/multi?api_key=${TMDB_KEY}&query=${encodeURIComponent(query)}&include_adult=false&language=uk-UA`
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
  search: (q: string) => Promise<MediaCard[]>
): Promise<MediaCard[]> {
  const match = await resolveTmdbMatch(title, origTitle, year, mediaType);
  if (!match) return [];

  const recs: Array<{ title: string; origTitle?: string; year?: string }> = [];
  const seen = new Set<string>();

  for (const endpoint of ["recommendations", "similar"]) {
    for (const lang of ["uk-UA", "ru-RU"]) {
      if (recs.length >= 10) break;
      try {
        const res = await fetch(
          `${TMDB_API}/${match.mediaType}/${match.id}/${endpoint}?api_key=${TMDB_KEY}&language=${lang}&page=1`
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
          if (recs.length >= 10) break;
        }
      } catch {
        // ignore
      }
    }
    if (recs.length >= 10) break;
  }

  if (recs.length === 0) return [];

  // Limit to 6 items and 2 concurrent searches to avoid RAM/DOMParser spikes on 1-2 GB TVs.
  const limited = recs.slice(0, 6);
  const settled: (MediaCard | null)[] = new Array(limited.length).fill(null);
  let nextIdx = 0;
  const workers = Array.from({ length: Math.min(2, limited.length) }, async () => {
    while (nextIdx < limited.length) {
      const idx = nextIdx++;
      const rec = limited[idx];
      let results = await search(rec.title).catch(() => []);
      if (results.length === 0 && rec.origTitle) {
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
