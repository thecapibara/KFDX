import {
  getBackdrop as tmdbGetBackdrop,
  getTvCoreHttp,
  type Bookmark,
  type EpisodeProgress,
  type EpisodesData,
  type MediaCard,
  type MediaDetails,
  type SearchItem,
  type SourceStatus,
  type StreamData,
  type WatchProgress,
} from "@kfdx/tv-core";
import { mobileStorageKey } from "@kfdx/mobile-shell";
import { sources } from "@udx-providers/index";

const progressKey = () => mobileStorageKey("watch_progress");
const episodeProgressKey = () => mobileStorageKey("episode_progress");
const bookmarksKey = () => mobileStorageKey("bookmarks");

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const SOURCE_ENDPOINTS = [
  { id: "eneyida", name: "Eneyida", url: "https://eneyida.tv/" },
  { id: "uaserials", name: "UASerials", url: "https://uaserials.pro/" },
  { id: "uafix", name: "UAFLIX", url: "https://uafix.net/" },
  { id: "anitube", name: "AniTube", url: "https://anitube.in.ua/" },
];

export const mobileApi = {
  getHomeCatalog: (filter?: string, genre?: string, page = 1): Promise<MediaCard[]> =>
    sources.getHomeCatalog(filter, genre, page),

  getCategoryCatalog: (
    category: string,
    genre?: string,
    filter?: string,
    page = 1
  ): Promise<MediaCard[]> => sources.getCategoryCatalog(category, genre, filter, page),

  searchMedia: (query: string): Promise<MediaCard[]> => sources.searchMedia(query),

  searchRelated: (query: string): Promise<MediaCard[]> =>
    sources.searchMedia(query, { typoFallback: false }),

  searchAutocomplete: (query: string): Promise<SearchItem[]> =>
    sources.searchAutocomplete(query).catch(() => []),

  getMediaDetails: (url: string, altUrls?: string[]): Promise<MediaDetails> =>
    sources.getMediaDetails(url, altUrls),

  getEpisodes: (mediaId: string, url: string, translatorId: string): Promise<EpisodesData> =>
    sources.getEpisodes(mediaId, translatorId, url),

  getStream: (
    mediaId: string,
    url: string,
    isSeries: boolean,
    translatorId?: string,
    season = 1,
    episode = 1
  ): Promise<StreamData> =>
    sources.getStream(mediaId, url, isSeries, translatorId, season, episode),

  getBackdrop: (
    title: string,
    origTitle?: string,
    year?: string,
    mediaType?: "movie" | "tv"
  ): Promise<string | null> => tmdbGetBackdrop(title, origTitle, year, mediaType),

  getWatchProgress: (): WatchProgress[] => readJson<WatchProgress[]>(progressKey(), []),

  saveWatchProgress: (item: WatchProgress): void => {
    const prev = readJson<WatchProgress[]>(progressKey(), []).filter(
      (p) => p.media_id !== item.media_id
    );
    writeJson(progressKey(), [item, ...prev].slice(0, 60));

    if (item.season && item.episode && item.duration_sec > 0) {
      mobileApi.saveEpisodeProgress({
        media_id: item.media_id,
        season: item.season,
        episode: item.episode,
        position_sec: item.position_sec,
        duration_sec: item.duration_sec,
        updated_at: item.updated_at,
      });
    }
  },

  deleteWatchProgress: (mediaId: string): WatchProgress[] => {
    const next = readJson<WatchProgress[]>(progressKey(), []).filter(
      (p) => p.media_id !== mediaId
    );
    writeJson(progressKey(), next);
    return next;
  },

  clearWatchProgress: (): void => {
    writeJson(progressKey(), []);
    writeJson(episodeProgressKey(), []);
  },

  getEpisodeProgress: (mediaId: string): EpisodeProgress[] =>
    readJson<EpisodeProgress[]>(episodeProgressKey(), []).filter((e) => e.media_id === mediaId),

  saveEpisodeProgress: (ep: EpisodeProgress): void => {
    const prev = readJson<EpisodeProgress[]>(episodeProgressKey(), []).filter(
      (e) => !(e.media_id === ep.media_id && e.season === ep.season && e.episode === ep.episode)
    );
    writeJson(episodeProgressKey(), [ep, ...prev].slice(0, 500));
  },

  getBookmarks: (): Bookmark[] => readJson<Bookmark[]>(bookmarksKey(), []),

  setBookmarkCategory: (bookmark: Bookmark, category: string | null): Bookmark[] => {
    const prev = readJson<Bookmark[]>(bookmarksKey(), []).filter(
      (b) => b.media_id !== bookmark.media_id
    );
    const next = category
      ? [{ ...bookmark, category, awaiting_release: category === "awaiting_release" }, ...prev]
      : prev;
    writeJson(bookmarksKey(), next);
    return next;
  },

  toggleBookmark: (bookmark: Bookmark): Bookmark[] => {
    const prev = readJson<Bookmark[]>(bookmarksKey(), []);
    const exists = prev.some((b) => b.media_id === bookmark.media_id);
    const next = exists
      ? prev.filter((b) => b.media_id !== bookmark.media_id)
      : [bookmark, ...prev];
    writeJson(bookmarksKey(), next);
    return next;
  },

  checkSourcesHealth: async (): Promise<SourceStatus[]> => {
    const http = getTvCoreHttp();
    return Promise.all(
      SOURCE_ENDPOINTS.map(async (src) => {
        const t0 = performance.now();
        try {
          const res = await http.request({ url: src.url, method: "GET", timeoutMs: 6000 });
          return {
            id: src.id,
            name: src.name,
            url: src.url,
            online: res.ok || res.status === 403 || res.status === 503,
            latency_ms: Math.round(performance.now() - t0),
            status_message: res.ok ? "OK" : `HTTP ${res.status}`,
          };
        } catch (e) {
          return {
            id: src.id,
            name: src.name,
            url: src.url,
            online: false,
            latency_ms: Math.round(performance.now() - t0),
            status_message: e instanceof Error ? e.message : "Offline",
          };
        }
      })
    );
  },

  exportUserDataJson: (): string =>
    JSON.stringify(
      {
        app: "udx-mobile",
        exportedAt: new Date().toISOString(),
        bookmarks: readJson<Bookmark[]>(bookmarksKey(), []),
        watchProgress: readJson<WatchProgress[]>(progressKey(), []),
        episodeProgress: readJson<EpisodeProgress[]>(episodeProgressKey(), []),
      },
      null,
      2
    ),

  importUserDataJson: (raw: string): boolean => {
    try {
      const parsed = JSON.parse(raw) as {
        bookmarks?: Bookmark[];
        watchProgress?: WatchProgress[];
        episodeProgress?: EpisodeProgress[];
      };
      if (Array.isArray(parsed.bookmarks)) writeJson(bookmarksKey(), parsed.bookmarks);
      if (Array.isArray(parsed.watchProgress)) writeJson(progressKey(), parsed.watchProgress);
      if (Array.isArray(parsed.episodeProgress))
        writeJson(episodeProgressKey(), parsed.episodeProgress);
      return true;
    } catch {
      return false;
    }
  },
};
