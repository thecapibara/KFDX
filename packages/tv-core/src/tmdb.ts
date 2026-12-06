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

export async function resolveTmdbMatch(
  title: string,
  origTitle?: string,
  year?: string,
  mediaType?: "movie" | "tv"
): Promise<TmdbMatch | null> {
  const candidates: Array<{ query: string; isLatin: boolean }> = [];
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
          const res = await fetch(
            `https://api.themoviedb.org/3/search/${st}?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(cand.query)}&include_adult=false&language=${lang}${yearParam}`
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

            const backdropUrl = `https://image.tmdb.org/t/p/w1280${item.backdrop_path}`;
            if (!best || score > best.score) {
              best = { score, id: item.id, mediaType: st, backdropUrl };
            }
          }

          if (best && best.score >= (!Number.isNaN(expectedYear) ? 100000 : 100)) {
            return { id: best.id, mediaType: best.mediaType, backdropUrl: best.backdropUrl };
          }
        } catch {}
      }
    }
  }

  return best ? { id: best.id, mediaType: best.mediaType, backdropUrl: best.backdropUrl } : null;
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
        const res = await fetch(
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
