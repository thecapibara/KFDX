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
import { createMobileSyncController, mobileStorageKey } from "@kfdx/mobile-shell";
import type { SyncSnapshot } from "@kfdx/sync-core";
import { sources } from "@udx-providers/index";

const progressKey = () => mobileStorageKey("watch_progress");
const episodeProgressKey = () => mobileStorageKey("episode_progress");
const bookmarksKey = () => mobileStorageKey("bookmarks");
const tombstonesKey = () => mobileStorageKey("sync_tombstones");

interface Tombstones {
  deleted_bookmarks: Record<string, number>;
  deleted_progress: Record<string, number>;
}

const getTombstones = (): Tombstones =>
  readJson<Tombstones>(tombstonesKey(), { deleted_bookmarks: {}, deleted_progress: {} });

const setTombstone = (kind: "bookmark" | "progress", mediaId: string, deleted: boolean): void => {
  const t = getTombstones();
  const map = kind === "bookmark" ? t.deleted_bookmarks : t.deleted_progress;
  if (deleted) {
    map[mediaId] = Math.floor(Date.now() / 1000);
  } else {
    delete map[mediaId];
  }
  writeJson(tombstonesKey(), t);
};

let onSyncDataMerged: (() => void) | null = null;
export function setOnSyncDataMerged(fn: (() => void) | null): void {
  onSyncDataMerged = fn;
}

export const syncController = createMobileSyncController("udx", {
  readLocal: (): SyncSnapshot => {
    const epsList = readJson<EpisodeProgress[]>(episodeProgressKey(), []);
    const episodes: SyncSnapshot["episodes"] = {};
    for (const ep of epsList) {
      if (!ep || !ep.media_id) continue;
      if (!episodes[ep.media_id]) episodes[ep.media_id] = [];
      episodes[ep.media_id].push(ep);
    }
    const tombstones = getTombstones();
    return {
      v: 1,
      updated_at: Math.floor(Date.now() / 1000),
      bookmarks: readJson<Bookmark[]>(bookmarksKey(), []),
      progress: readJson<WatchProgress[]>(progressKey(), []),
      episodes,
      deleted_bookmarks: tombstones.deleted_bookmarks,
      deleted_progress: tombstones.deleted_progress,
    };
  },
  writeLocal: (merged: SyncSnapshot): void => {
    writeJson(bookmarksKey(), merged.bookmarks);
    writeJson(progressKey(), merged.progress);
    const flatEps: EpisodeProgress[] = [];
    for (const mediaId of Object.keys(merged.episodes || {})) {
      for (const ep of merged.episodes[mediaId] || []) {
        flatEps.push(ep);
      }
    }
    writeJson(episodeProgressKey(), flatEps.slice(0, 500));
    writeJson(tombstonesKey(), {
      deleted_bookmarks: merged.deleted_bookmarks || {},
      deleted_progress: merged.deleted_progress || {},
    });
    if (onSyncDataMerged) onSyncDataMerged();
  },
}, "udx_mobile");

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
    setTombstone("progress", item.media_id, false);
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
    syncController.schedulePush();
  },

  deleteWatchProgress: (mediaId: string): WatchProgress[] => {
    setTombstone("progress", mediaId, true);
    const next = readJson<WatchProgress[]>(progressKey(), []).filter(
      (p) => p.media_id !== mediaId
    );
    writeJson(progressKey(), next);
    writeJson(
      episodeProgressKey(),
      readJson<EpisodeProgress[]>(episodeProgressKey(), []).filter((e) => e.media_id !== mediaId)
    );
    syncController.schedulePush();
    return next;
  },

  clearWatchProgress: (): void => {
    const prev = readJson<WatchProgress[]>(progressKey(), []);
    const t = getTombstones();
    const now = Math.floor(Date.now() / 1000);
    for (const p of prev) t.deleted_progress[p.media_id] = now;
    writeJson(tombstonesKey(), t);
    writeJson(progressKey(), []);
    writeJson(episodeProgressKey(), []);
    syncController.schedulePush();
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
    setTombstone("bookmark", bookmark.media_id, !category);
    const prev = readJson<Bookmark[]>(bookmarksKey(), []).filter(
      (b) => b.media_id !== bookmark.media_id
    );
    const next = category
      ? [
          {
            ...bookmark,
            category,
            awaiting_release: category === "awaiting_release",
            added_at: Math.floor(Date.now() / 1000),
          },
          ...prev,
        ]
      : prev;
    writeJson(bookmarksKey(), next);
    syncController.schedulePush();
    return next;
  },

  toggleBookmark: (bookmark: Bookmark): Bookmark[] => {
    const prev = readJson<Bookmark[]>(bookmarksKey(), []);
    const exists = prev.some((b) => b.media_id === bookmark.media_id);
    setTombstone("bookmark", bookmark.media_id, exists);
    const next = exists
      ? prev.filter((b) => b.media_id !== bookmark.media_id)
      : [{ ...bookmark, added_at: Math.floor(Date.now() / 1000) }, ...prev];
    writeJson(bookmarksKey(), next);
    syncController.schedulePush();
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

};
