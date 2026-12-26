import {
  getBackdrop as tmdbGetBackdrop,
  getTmdbRecommendations as tmdbGetRecommendations,
  type BaseAppSettings as AppSettings,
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
import { getTvSyncEngine, platform, recordTvSyncTombstone } from "@kfdx/tv-shell";
import { sources } from "./providers";

const SOURCE_BASES = [
  "https://eneyida.tv",
  "https://uaserials.com",
  "https://uafix.net",
  "https://anitube.in.ua",
];

async function probeSource(url: string): Promise<SourceStatus> {
  const start = performance.now();
  try {
    const res = await platform.http.request({ url, method: "GET", timeoutMs: 8000 });
    return {
      url,
      online: res.ok,
      latency_ms: Math.round(performance.now() - start),
      message: res.ok ? "OK" : `HTTP ${res.status}`,
    };
  } catch (e) {
    return {
      url,
      online: false,
      latency_ms: Math.round(performance.now() - start),
      message: e instanceof Error ? e.message : "Недоступно",
    };
  }
}

function getStoredProgress(): WatchProgress[] {
  try {
    const raw = localStorage.getItem("udx_watch_progress");
    if (raw) {
      const parsed = JSON.parse(raw) as WatchProgress[];
      if (Array.isArray(parsed)) {
        return parsed.filter((p) => Boolean(p?.title) && p.title !== "Без назви");
      }
    }
  } catch {}
  return [];
}

function saveStoredProgress(items: WatchProgress[]) {
  try {
    const capped = items.slice(0, 50);
    if (items.length > 50) {
      const kept = new Set(capped.map((i) => i.media_id));
      for (const evicted of items.slice(50)) {
        if (!kept.has(evicted.media_id)) {
          localStorage.removeItem(`udx_episode_progress_${evicted.media_id}`);
        }
      }
    }
    localStorage.setItem("udx_watch_progress", JSON.stringify(capped));
  } catch {}
}

function getStoredBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem("udx_bookmarks");
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

function saveStoredBookmarks(items: Bookmark[]) {
  try {
    localStorage.setItem("udx_bookmarks", JSON.stringify(items));
  } catch {}
}

function upsertStoredEpisodeProgress(mediaId: string, item: EpisodeProgress) {
  try {
    const key = `udx_episode_progress_${mediaId}`;
    const raw = localStorage.getItem(key);
    const list: EpisodeProgress[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex((p) => p.season === item.season && p.episode === item.episode);
    if (idx >= 0) {
      list[idx] = item;
    } else {
      list.push(item);
    }
    list.sort((a, b) => (a.season === b.season ? a.episode - b.episode : a.season - b.season));
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
}

// ==================== UNIFIED PLATFORM API (ZERO TAURI, ZERO CLOUDFLARE) ====================

export const api = {
  getSettings: async (): Promise<AppSettings> => {
    try {
      const raw = localStorage.getItem("udx_settings");
      if (raw) return JSON.parse(raw);
    } catch {}
    return {
      proxy_url: "",
      preferred_quality: "720p",
      preferred_translator: "Українська",
      autoplay_next: true,
    };
  },

  updateSettings: async (settings: AppSettings): Promise<void> => {
    localStorage.setItem("udx_settings", JSON.stringify(settings));
  },

  checkSources: async (): Promise<SourceStatus[]> => {
    return Promise.all(SOURCE_BASES.map((url) => probeSource(url)));
  },

  saveWatchProgress: async (progress: WatchProgress): Promise<void> => {
    recordTvSyncTombstone("progress", progress.media_id, false);
    if (progress.season != null && progress.episode != null) {
      upsertStoredEpisodeProgress(progress.media_id, {
        media_id: progress.media_id,
        season: progress.season,
        episode: progress.episode,
        position_sec: progress.position_sec,
        duration_sec: progress.duration_sec,
        updated_at: progress.updated_at,
      });
    }
    const items = getStoredProgress().filter((p) => p.media_id !== progress.media_id);
    items.unshift(progress);
    saveStoredProgress(items.slice(0, 50));
    getTvSyncEngine().schedulePush();
  },

  getWatchProgress: async (mediaId: string): Promise<WatchProgress | null> => {
    return getStoredProgress().find((p) => p.media_id === mediaId) || null;
  },

  getContinueWatching: async (limit = 20): Promise<WatchProgress[]> => {
    return getStoredProgress().slice(0, limit);
  },

  deleteWatchProgress: async (mediaId: string): Promise<boolean> => {
    recordTvSyncTombstone("progress", mediaId, true);
    try {
      localStorage.removeItem(`udx_episode_progress_${mediaId}`);
    } catch {}
    const items = getStoredProgress().filter((p) => p.media_id !== mediaId);
    saveStoredProgress(items);
    getTvSyncEngine().schedulePush();
    return true;
  },

  getEpisodeProgress: async (mediaId: string): Promise<EpisodeProgress[]> => {
    try {
      const raw = localStorage.getItem(`udx_episode_progress_${mediaId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  },

  toggleBookmark: async (bookmark: Bookmark): Promise<boolean> => {
    const items = getStoredBookmarks();
    const index = items.findIndex((b) => b.media_id === bookmark.media_id);
    if (index >= 0) {
      recordTvSyncTombstone("bookmark", bookmark.media_id, true);
      items.splice(index, 1);
      saveStoredBookmarks(items);
      getTvSyncEngine().schedulePush();
      return false;
    }
    recordTvSyncTombstone("bookmark", bookmark.media_id, false);
    items.unshift({ ...bookmark, added_at: Math.floor(Date.now() / 1000) });
    saveStoredBookmarks(items);
    getTvSyncEngine().schedulePush();
    return true;
  },

  getBookmarks: async (category?: string): Promise<Bookmark[]> => {
    const items = getStoredBookmarks();
    if (!category || category === "all") return items;
    return items.filter((b) => b.category === category);
  },

  isBookmarked: async (mediaId: string): Promise<string | null> => {
    const found = getStoredBookmarks().find((b) => b.media_id === mediaId);
    return found ? found.category : null;
  },

  checkPendingBookmarkReleases: async (): Promise<Bookmark[]> => {
    const items = getStoredBookmarks();
    const pending = items.filter((b) => b.awaiting_release).slice(0, 8);
    if (pending.length === 0) return [];
    const released: Bookmark[] = [];
    for (let i = 0; i < pending.length; i += 2) {
      const batch = pending.slice(i, i + 2);
      const results = await Promise.all(
        batch.map(async (bm) => {
          try {
            const det = await sources.getMediaDetails(bm.media_url);
            const isAvailable = det.translators.length > 0 || Boolean(det.initial_streams);
            return isAvailable ? { bm, poster: det.poster || bm.poster_url } : null;
          } catch {
            return null;
          }
        })
      );
      for (const hit of results) {
        if (!hit) continue;
        const idx = items.findIndex((b) => b.media_id === hit.bm.media_id);
        if (idx >= 0) {
          items[idx] = { ...items[idx], awaiting_release: false, poster_url: hit.poster };
          released.push(items[idx]);
        }
      }
    }
    if (released.length > 0) saveStoredBookmarks(items);
    return released;
  },

  getHomeCatalog: async (filter?: string, genre?: string, page?: number): Promise<MediaCard[]> => {
    try {
      return await sources.getHomeCatalog(filter, genre, page);
    } catch (e) {
      console.warn("[UDX] getHomeCatalog failed:", e);
      return [];
    }
  },

  getCategoryCatalog: async (
    category: string,
    genre?: string,
    filter?: string,
    page?: number
  ): Promise<MediaCard[]> => {
    return sources.getCategoryCatalog(category, genre, filter, page);
  },

  searchMedia: async (query: string): Promise<MediaCard[]> => {
    try {
      return await sources.searchMedia(query);
    } catch (e) {
      console.warn("[UDX] searchMedia failed:", e);
      return [];
    }
  },

  searchAutocomplete: async (query: string): Promise<SearchItem[]> => {
    try {
      return await sources.searchAutocomplete(query);
    } catch {
      return [];
    }
  },

  getMediaDetails: async (itemUrl: string): Promise<MediaDetails> => {
    return sources.getMediaDetails(itemUrl);
  },

  getStream: async (
    mediaId: string,
    refererUrl: string,
    isSeries: boolean,
    translatorId?: string,
    season?: number,
    episode?: number
  ): Promise<StreamData> => {
    return sources.getStream(mediaId, refererUrl, isSeries, translatorId, season, episode);
  },

  getEpisodes: async (
    mediaId: string,
    translatorId: string,
    refererUrl: string
  ): Promise<EpisodesData> => {
    return sources.getEpisodes(mediaId, translatorId, refererUrl);
  },

  setFullscreenMode: async (enabled: boolean): Promise<boolean> => enabled,
  startDragWindow: async (): Promise<void> => {},
  openUrl: async (url: string): Promise<void> => {
    window.open(url, "_blank");
  },

  getTurboStreamUrl: async (rawUrl: string): Promise<string> => rawUrl,
  getTurboStats: async () => ({
    enabled: false,
    port: 0,
    buffered_mb: 0,
    total_prefetched_mb: 0,
    active_workers: 0,
    cdn_mode: "Native",
  }),
  selectFastestCdn: async (_streamUrl: string): Promise<[string, number]> => ["auto", 0],

  getBackdrop: async (
    title: string,
    origTitle?: string,
    year?: string,
    mediaType?: "movie" | "tv"
  ): Promise<string | null> => {
    try {
      return await tmdbGetBackdrop(title, origTitle, year, mediaType);
    } catch {
      return null;
    }
  },

  getTmdbRecommendations: async (
    title: string,
    origTitle?: string,
    year?: string,
    mediaType?: "movie" | "tv",
    excludeId?: string
  ): Promise<MediaCard[]> => {
    try {
      return await tmdbGetRecommendations(title, origTitle, year, mediaType, excludeId, (q) =>
        sources.searchMedia(q, { typoFallback: false })
      );
    } catch {
      return [];
    }
  },

  getSystemTime: async (): Promise<string> => {
    return new Date().toLocaleTimeString("uk-UA", {
      hour: "2-digit",
      minute: "2-digit",
    });
  },
};
