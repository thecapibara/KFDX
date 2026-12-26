/**
 * Multi-provider tandem for UDX-TV.
 *
 * Mirrors the orchestration in `UDX/src-tauri/src/commands/mod.rs`, but runs
 * entirely in the TV WebView: cross-provider dedup, fuzzy search fallback,
 * alternate-provider details merging and lazy stream resolution.
 */
import type {
  EpisodeTab,
  EpisodesData,
  MediaCard,
  MediaDetails,
  SearchItem,
  SeasonTab,
  StreamData,
} from "@kfdx/tv-core";
import { eneyida } from "./eneyida";
import { uafix } from "./uafix";
import { uaserials } from "./uaserials";
import { anitube } from "./anitube";
import type { Provider, ProviderDetailsResult } from "@kfdx/tv-core";
import {
  deduplicateCards,
  disambiguateTranslatorNames,
  filterIrrelevantSearchResults,
  interleaveAndDedupSearchItemsMulti,
  interleaveMulti,
} from "@kfdx/tv-core";
import { suggestTypoCorrections } from "@kfdx/tv-core";
import { suggestTitlesForQuery } from "@kfdx/tv-core";

const providers: Provider[] = [eneyida, uafix, uaserials, anitube];

function pickProvider(url: string): Provider {
  return providers.find((p) => p.matches(url)) ?? eneyida;
}

function pickProviderForTranslator(translatorId: string, refererUrl: string): Provider {
  if (translatorId.startsWith("uafix:")) return uafix;
  if (translatorId.startsWith("anitube:")) return anitube;
  if (translatorId.startsWith("uaserials:")) return uaserials;
  if (translatorId.startsWith("eneyida:")) return eneyida;
  return pickProvider(refererUrl);
}

// Bounded LRU in-memory caches so long TV sessions stay within tight RAM budgets.
const DETAILS_CACHE_MAX = 30;
const ALT_URL_CACHE_MAX = 300;
const detailsCache = new Map<string, ProviderDetailsResult>();
const altUrlRegistry = new Map<string, string[]>();

function lruGet<T>(map: Map<string, T>, key: string): T | null {
  const val = map.get(key);
  if (val === undefined) return null;
  map.delete(key);
  map.set(key, val);
  return val;
}

function lruSet<T>(map: Map<string, T>, key: string, val: T, max: number): void {
  if (map.has(key)) map.delete(key);
  else if (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, val);
}

function cacheKey(url: string): string {
  return (url || "").trim().replace(/\/+$/, "");
}

/** Remember alt provider URLs discovered by dedup so details can merge them later. */
function rememberAltUrls(cards: MediaCard[]) {
  for (const card of cards) {
    if (card.alt_urls && card.alt_urls.length > 0) {
      lruSet(altUrlRegistry, cacheKey(card.url), card.alt_urls.slice(0, 3), ALT_URL_CACHE_MAX);
    }
  }
}

/** Collapse full (`media|tid|s|e`) lazy keys to the short (`tid|s|e`) form. */
function normalizeLazy(lazy: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(lazy)) {
    const parts = key.split("|");
    if (parts.length === 4) out[`${parts[1]}|${parts[2]}|${parts[3]}`] = value;
    else out[key] = value;
  }
  return out;
}

async function fetchDetails(itemUrl: string): Promise<ProviderDetailsResult> {
  const provider = pickProvider(itemUrl);
  const result = await provider.getDetailsWithStreams(itemUrl);
  result.lazy = normalizeLazy(result.lazy);
  lruSet(detailsCache, cacheKey(itemUrl), result, DETAILS_CACHE_MAX);
  lruSet(detailsCache, cacheKey(result.details.url), result, DETAILS_CACHE_MAX);
  return result;
}

function getCachedDetails(refererUrl: string): ProviderDetailsResult | null {
  return lruGet(detailsCache, cacheKey(refererUrl));
}

async function safe<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch {
    return fallback;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

async function searchAllProviders(query: string): Promise<MediaCard[]> {
  const [en, uas, uf, at] = await Promise.all([
    safe(eneyida.searchMedia(query), []),
    safe(uaserials.searchMedia(query), []),
    safe(uafix.searchMedia(query), []),
    safe(anitube.searchMedia(query), []),
  ]);
  return interleaveMulti([en, uas, uf, at]);
}

const isSeoBoilerplate = (s: string): boolean => {
  const low = s.trim().toLowerCase();
  return (
    low.startsWith("дивитись нові серії") ||
    low.startsWith("дивитися нові серії") ||
    low.startsWith("дивитись онлайн") ||
    low.startsWith("дивитися онлайн")
  );
};

/** Merge a secondary provider's details/streams into the primary result. */
function mergeAltProviderDetails(primary: ProviderDetailsResult, alt: ProviderDetailsResult) {
  const primaryHadTranslators = primary.details.translators.length > 0;
  for (const tr of alt.details.translators) {
    tr.is_active = primaryHadTranslators ? false : primary.details.translators.length === 0;
    if (!primary.details.translators.some((t) => t.id === tr.id)) {
      primary.details.translators.push(tr);
    }
  }
  if (primary.details.seasons.length === 0 && alt.details.seasons.length) {
    primary.details.seasons = alt.details.seasons;
  }
  if (primary.details.episodes.length === 0 && alt.details.episodes.length) {
    primary.details.episodes = alt.details.episodes;
  }
  if (!primary.details.related?.length && alt.details.related?.length) {
    primary.details.related = alt.details.related;
  }

  const weakPoster =
    !primary.details.poster.trim() || primary.details.poster.toLowerCase().includes("uafix.");
  const betterPoster =
    Boolean(alt.details.poster.trim()) && !alt.details.poster.toLowerCase().includes("uafix.");
  if (weakPoster && betterPoster) primary.details.poster = alt.details.poster;

  if (!primary.details.high_res_poster && alt.details.high_res_poster) {
    primary.details.high_res_poster = alt.details.high_res_poster;
  }
  if (!primary.details.orig_title && alt.details.orig_title) {
    primary.details.orig_title = alt.details.orig_title;
  }
  if (!primary.details.imdb_rating && alt.details.imdb_rating) {
    primary.details.imdb_rating = alt.details.imdb_rating;
  }

  const weakDesc =
    !primary.details.description.trim() || isSeoBoilerplate(primary.details.description);
  const betterDesc =
    Boolean(alt.details.description.trim()) && !isSeoBoilerplate(alt.details.description);
  if (weakDesc && betterDesc) primary.details.description = alt.details.description;

  if (!primary.details.initial_streams) primary.details.initial_streams = alt.details.initial_streams;

  Object.assign(primary.streams, alt.streams);
  Object.assign(primary.lazy, alt.lazy);
}

interface TabEntry {
  season: number;
  episode: number;
}

interface StreamEntry extends TabEntry {
  stream: StreamData;
}

interface LazyEntry extends TabEntry {
  payload: string;
}

function collectEntries(streams: Record<string, StreamData>, translatorId: string): StreamEntry[] {
  const prefix = `${translatorId}|`;
  const byKey = new Map<string, StreamEntry>();

  for (const [key, stream] of Object.entries(streams)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length).split("|");
    if (rest.length !== 2) continue;
    const season = parseInt(rest[0], 10);
    const episode = parseInt(rest[1], 10);
    if (Number.isNaN(season) || Number.isNaN(episode)) continue;
    byKey.set(`${season}|${episode}`, { season, episode, stream });
  }

  return Array.from(byKey.values()).sort((a, b) =>
    a.season === b.season ? a.episode - b.episode : a.season - b.season
  );
}

function collectLazy(lazy: Record<string, string>, translatorId: string): LazyEntry[] {
  const prefix = `${translatorId}|`;
  const byKey = new Map<string, LazyEntry>();

  for (const [key, payload] of Object.entries(lazy)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length).split("|");
    if (rest.length !== 2) continue;
    const season = parseInt(rest[0], 10);
    const episode = parseInt(rest[1], 10);
    if (Number.isNaN(season) || Number.isNaN(episode)) continue;
    byKey.set(`${season}|${episode}`, { season, episode, payload });
  }

  return Array.from(byKey.values()).sort((a, b) =>
    a.season === b.season ? a.episode - b.episode : a.season - b.season
  );
}

function buildTabs(entries: TabEntry[]): { seasons: SeasonTab[]; episodes: EpisodeTab[] } {
  const seasons: SeasonTab[] = [];
  const seen = new Set<number>();
  const episodes: EpisodeTab[] = [];

  for (const { season, episode } of entries) {
    if (!seen.has(season)) {
      seen.add(season);
      seasons.push({ id: String(season), title: `${season} сезон` });
    }
    episodes.push({
      season_id: String(season),
      episode_id: String(episode),
      title: `Серія ${episode}`,
    });
  }

  return { seasons, episodes };
}

export const sources = {
  getHomeCatalog: async (filter?: string, genre?: string, page?: number): Promise<MediaCard[]> => {
    if (filter === "watching") {
      // The RDX-TV home screen asks for a second "watching" row; map it to popular titles.
      const [en, uas, uf] = await Promise.all([
        safe(eneyida.getCatalog("new", "films", "popular", page), []),
        safe(uaserials.getCatalog("films", undefined, "popular", page), []),
        safe(uafix.getCatalog("films", undefined, "popular", page), []),
      ]);
      const cards = interleaveMulti([en, uas, uf]);
      rememberAltUrls(cards);
      return cards;
    }

    const [en, uasFilms, uasSeries, uasCartoons, uasAnime, ufFilms, ufSeries, ufCartoons, ufAnime] =
      await Promise.all([
        safe(eneyida.getCatalog("new", genre, filter, page), []),
        safe(uaserials.getCatalog("films", undefined, filter, page), []),
        safe(uaserials.getCatalog("series", undefined, filter, page), []),
        safe(uaserials.getCatalog("cartoons", undefined, filter, page), []),
        safe(uaserials.getCatalog("anime", undefined, filter, page), []),
        safe(uafix.getCatalog("films", undefined, filter, page), []),
        safe(uafix.getCatalog("series", undefined, filter, page), []),
        safe(uafix.getCatalog("cartoons", undefined, filter, page), []),
        safe(uafix.getCatalog("anime", undefined, filter, page), []),
      ]);

    const uas = interleaveMulti([uasFilms, uasSeries, uasCartoons, uasAnime]);
    const uaf = interleaveMulti([ufFilms, ufSeries, ufCartoons, ufAnime]);
    const cards = interleaveMulti([en, uas, uaf]);
    rememberAltUrls(cards);
    return cards;
  },

  getCategoryCatalog: async (
    category: string,
    genre?: string,
    filter?: string,
    page?: number
  ): Promise<MediaCard[]> => {
    const isAnime = category === "animation" || category === "anime" || genre === "animation";

    if (isAnime) {
      const [en, uas, uf, at] = await Promise.all([
        safe(eneyida.getCatalog(category, genre, filter, page), []),
        safe(uaserials.getCatalog("anime", genre, filter, page), []),
        safe(uafix.getCatalog("anime", genre, filter, page), []),
        safe(anitube.getCatalog(category, genre, filter, page), []),
      ]);
      const cards = interleaveMulti([en, uas, uf, at]);
      rememberAltUrls(cards);
      return cards;
    }

    const [en, uas, uf] = await Promise.all([
      safe(eneyida.getCatalog(category, genre, filter, page), []),
      safe(uaserials.getCatalog(category, genre, filter, page), []),
      safe(uafix.getCatalog(category, genre, filter, page), []),
    ]);
    const cards = interleaveMulti([en, uas, uf]);
    rememberAltUrls(cards);
    return cards;
  },

  searchMedia: async (
    query: string,
    opts?: { typoFallback?: boolean }
  ): Promise<MediaCard[]> => {
    const raw = await searchAllProviders(query);
    const { results, strong } = filterIrrelevantSearchResults(raw, query);

    let best = results;
    let bestStrong = strong;

    // Typo-tolerant fallback when the direct search has fewer than three strong hits.
    if ((opts?.typoFallback ?? true) && strong < 3 && query.trim().length >= 3) {
      const corrections = await suggestTypoCorrections(query, suggestTitlesForQuery);
      if (corrections.length > 0) {
        let pool = raw.slice();
        for (const corr of corrections) {
          const extra = await searchAllProviders(corr);
          if (extra.length > 0) pool = deduplicateCards(pool.concat(extra));
        }

        for (const cand of [query, ...corrections]) {
          const scored = filterIrrelevantSearchResults(pool, cand);
          if (scored.strong > bestStrong) {
            bestStrong = scored.strong;
            best = scored.results;
          }
        }
      }
    }

    rememberAltUrls(best);
    return best;
  },

  searchAutocomplete: async (query: string): Promise<SearchItem[]> => {
    const [en, uas, uf, at] = await Promise.all([
      safe(eneyida.searchAutocomplete(query), []),
      safe(uaserials.searchAutocomplete(query), []),
      safe(uafix.searchAutocomplete(query), []),
      safe(anitube.searchAutocomplete(query), []),
    ]);
    return interleaveAndDedupSearchItemsMulti([en, uas, uf, at], 12);
  },

  getMediaDetails: async (itemUrl: string, altUrls?: string[]): Promise<MediaDetails> => {
    let result = getCachedDetails(itemUrl);

    if (!result) {
      const alts = (altUrls ?? altUrlRegistry.get(cacheKey(itemUrl)) ?? [])
        .map((u) => u.trim())
        .filter((u) => u && u !== itemUrl)
        .slice(0, 2);

      result = await fetchDetails(itemUrl);
      if (alts.length > 0) {
        const altResults = await Promise.all(
          alts.map((u) => withTimeout(fetchDetails(u), 7000, null))
        );
        let anyAltMissed = false;
        for (const alt of altResults) {
          if (alt) mergeAltProviderDetails(result, alt);
          else anyAltMissed = true;
        }
        if (
          anyAltMissed &&
          result.details.translators.length === 0 &&
          !result.details.initial_streams
        ) {
          detailsCache.delete(cacheKey(itemUrl));
        }
      }
    }

    disambiguateTranslatorNames(result.details.translators);
    return result.details;
  },

  getStream: async (
    _mediaId: string,
    refererUrl: string,
    isSeries: boolean,
    translatorId?: string,
    season = 1,
    episode = 1
  ): Promise<StreamData> => {
    const tid = translatorId || "eneyida:0";
    const result = getCachedDetails(refererUrl) ?? (await fetchDetails(refererUrl));
    const key = `${tid}|${season}|${episode}`;

    let stream = result.streams[key];
    if (!stream) {
      const payload = result.lazy[key];
      const provider = pickProviderForTranslator(tid, refererUrl);
      if (payload && provider.resolveLazy) {
        stream = await provider.resolveLazy(payload, refererUrl);
        result.streams[key] = stream;
      }
    }

    if (stream) return stream;

    if (!isSeries && result.details.initial_streams) {
      return result.details.initial_streams;
    }

    throw new Error(
      isSeries
        ? "Ця серія ще недоступна для обраного перекладу"
        : "Потоки відтворення недоступні для обраного перекладу"
    );
  },

  getEpisodes: async (
    _mediaId: string,
    translatorId: string,
    refererUrl: string
  ): Promise<EpisodesData> => {
    const result = getCachedDetails(refererUrl) ?? (await fetchDetails(refererUrl));

    const streamEntries = collectEntries(result.streams, translatorId);
    const lazyEntries = collectLazy(result.lazy, translatorId);

    // Prefer the lazy map when it knows about more episodes than resolved streams.
    if (lazyEntries.length > streamEntries.length) {
      const { seasons, episodes } = buildTabs(lazyEntries);
      const first = lazyEntries[0];
      let stream =
        streamEntries.find((e) => e.season === first.season && e.episode === first.episode)?.stream ??
        null;

      if (!stream) {
        const provider = pickProviderForTranslator(translatorId, refererUrl);
        if (provider.resolveLazy) {
          try {
            stream = await provider.resolveLazy(first.payload, refererUrl);
            result.streams[`${translatorId}|${first.season}|${first.episode}`] = stream;
          } catch {
            stream = null;
          }
        }
      }

      return { seasons, episodes, stream_data: stream };
    }

    if (streamEntries.length > 0) {
      const { seasons, episodes } = buildTabs(streamEntries);
      return { seasons, episodes, stream_data: streamEntries[0].stream };
    }

    return {
      seasons: result.details.seasons,
      episodes: result.details.episodes,
      stream_data: result.details.initial_streams,
    };
  },
};
