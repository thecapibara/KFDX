/**
 * Multi-provider tandem for UDX-TV.
 *
 * Mirrors the orchestration in `UDX/src-tauri/src/commands/mod.rs`, but runs
 * entirely in the TV WebView. Providers are added incrementally; each exposes
 * the same `Provider` contract from `./types`.
 */
import type {
  EpisodeTab,
  EpisodesData,
  MediaCard,
  MediaDetails,
  SearchItem,
  SeasonTab,
  StreamData,
} from "../../types";
import { eneyida } from "./eneyida";
import type { Provider, ProviderDetailsResult } from "./types";

const providers: Provider[] = [eneyida];

function pickProvider(url: string): Provider {
  return providers.find((p) => p.matches(url)) ?? eneyida;
}

// In-memory details/streams cache keyed by media page URL. TV sessions are short
// and single-user, so an unbounded-but-small map is sufficient (cleared on reload).
const detailsCache = new Map<string, ProviderDetailsResult>();

function cacheKey(url: string): string {
  return (url || "").trim().replace(/\/+$/, "");
}

async function fetchDetails(itemUrl: string): Promise<ProviderDetailsResult> {
  const provider = pickProvider(itemUrl);
  const result = await provider.getDetailsWithStreams(itemUrl);
  detailsCache.set(cacheKey(itemUrl), result);
  detailsCache.set(cacheKey(result.details.url), result);
  return result;
}

function getCachedDetails(refererUrl: string): ProviderDetailsResult | null {
  return detailsCache.get(cacheKey(refererUrl)) ?? null;
}

interface StreamEntry {
  season: number;
  episode: number;
  stream: StreamData;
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

function buildTabs(entries: StreamEntry[]): { seasons: SeasonTab[]; episodes: EpisodeTab[] } {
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
    // The RDX-TV home screen asks for a second "watching" row; map it to popular films.
    if (filter === "watching") {
      return eneyida.getCatalog("new", "films", "popular", page);
    }
    return eneyida.getCatalog("new", genre, filter, page);
  },

  getCategoryCatalog: async (
    category: string,
    genre?: string,
    filter?: string,
    page?: number
  ): Promise<MediaCard[]> => {
    return eneyida.getCatalog(category, genre, filter, page);
  },

  searchMedia: async (query: string): Promise<MediaCard[]> => {
    return eneyida.searchMedia(query);
  },

  searchAutocomplete: async (query: string): Promise<SearchItem[]> => {
    return eneyida.searchAutocomplete(query);
  },

  getMediaDetails: async (itemUrl: string, _altUrls?: string[]): Promise<MediaDetails> => {
    const cached = getCachedDetails(itemUrl);
    if (cached) return cached.details;
    const result = await fetchDetails(itemUrl);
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

    const stream = result.streams[`${tid}|${season}|${episode}`];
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

    const entries = collectEntries(result.streams, translatorId);
    if (entries.length > 0) {
      const { seasons, episodes } = buildTabs(entries);
      return { seasons, episodes, stream_data: entries[0].stream };
    }

    return {
      seasons: result.details.seasons,
      episodes: result.details.episodes,
      stream_data: result.details.initial_streams,
    };
  },
};
