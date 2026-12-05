import { sources } from "./providers";
import { ENEYIDA_BASE } from "./providers/eneyida";
import { getBackdrop as tmdbGetBackdrop, getTmdbRecommendations as tmdbGetRecommendations } from "./providers/tmdb";
import type {
  AppSettings,
  Bookmark,
  EpisodeProgress,
  EpisodesData,
  MediaCard,
  MediaDetails,
  MirrorStatus,
  SearchItem,
  SmartRotationResult,
  StreamData,
  WatchProgress,
} from "../types";

/** Known provider entry points (reachability probes / settings display). */
const PROVIDER_BASES = [
  ENEYIDA_BASE,
  "https://uafix.net",
  "https://uaserials.com",
  "https://anitube.in.ua",
];

function getStoredProgress(): WatchProgress[] {
  try {
    const raw = localStorage.getItem("rdx_watch_progress");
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
    localStorage.setItem("rdx_watch_progress", JSON.stringify(items));
  } catch {}
}

function getStoredBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem("rdx_bookmarks");
    if (raw) return JSON.parse(raw);
  } catch {}
  return [];
}

function saveStoredBookmarks(items: Bookmark[]) {
  try {
    localStorage.setItem("rdx_bookmarks", JSON.stringify(items));
  } catch {}
}

function upsertStoredEpisodeProgress(mediaId: string, item: EpisodeProgress) {
  try {
    const key = `rdx_episode_progress_${mediaId}`;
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

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await worker(items[current]);
    }
  });
  await Promise.all(runners);
  return results;
}

function syntheticStatus(url: string): MirrorStatus {
  return {
    mirror_url: url.replace(/\/+$/, ""),
    online: true,
    latency_ms: 0,
    status_message: "OK",
    catalog_available: true,
    stream_available: true,
  };
}

// ==================== UNIFIED PLATFORM API (ZERO TAURI, ZERO CLOUDFLARE) ====================

export const api = {
  getSettings: async (): Promise<AppSettings> => {
    try {
      const raw = localStorage.getItem("rdx_settings");
      if (raw) return JSON.parse(raw);
    } catch {}
    return {
      active_mirror: ENEYIDA_BASE,
      custom_mirrors: [],
      proxy_url: "",
      preferred_quality: "720p",
      preferred_translator: "Українська",
      autoplay_next: true,
    };
  },

  updateSettings: async (settings: AppSettings): Promise<void> => {
    localStorage.setItem("rdx_settings", JSON.stringify(settings));
  },

  saveWatchProgress: async (progress: WatchProgress): Promise<void> => {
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
  },

  getWatchProgress: async (mediaId: string): Promise<WatchProgress | null> => {
    return getStoredProgress().find((p) => p.media_id === mediaId) || null;
  },

  getContinueWatching: async (limit = 20): Promise<WatchProgress[]> => {
    return getStoredProgress().slice(0, limit);
  },

  deleteWatchProgress: async (mediaId: string): Promise<boolean> => {
    try {
      localStorage.removeItem(`rdx_episode_progress_${mediaId}`);
    } catch {}
    const items = getStoredProgress().filter((p) => p.media_id !== mediaId);
    saveStoredProgress(items);
    return true;
  },

  getEpisodeProgress: async (mediaId: string): Promise<EpisodeProgress[]> => {
    try {
      const raw = localStorage.getItem(`rdx_episode_progress_${mediaId}`);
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
      items.splice(index, 1);
      saveStoredBookmarks(items);
      return false;
    }
    items.unshift(bookmark);
    saveStoredBookmarks(items);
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
    return [];
  },

  checkMirrorStatus: async (mirrorUrl: string): Promise<MirrorStatus> => {
    return syntheticStatus(mirrorUrl);
  },

  checkAllMirrors: async (mirrorUrls: string[]): Promise<MirrorStatus[]> => {
    return mapWithConcurrency(mirrorUrls, 4, async (url) => syntheticStatus(url));
  },

  smartSelectMirror: async (forceRotate = false): Promise<SmartRotationResult> => {
    const s = await api.getSettings();
    const candidates = Array.from(
      new Set([s.active_mirror, ...PROVIDER_BASES, ...s.custom_mirrors].filter(Boolean))
    );
    const statuses = candidates.map((u) => syntheticStatus(u));
    const selected_mirror = s.active_mirror || ENEYIDA_BASE;
    if (forceRotate) {
      const next = candidates.find((u) => u !== selected_mirror) || selected_mirror;
      await api.setActiveMirror(next);
      return { selected_mirror: next, switched: next !== selected_mirror, statuses };
    }
    return { selected_mirror, switched: false, statuses };
  },

  getActiveMirror: async (): Promise<string> => {
    const s = await api.getSettings();
    return s.active_mirror || ENEYIDA_BASE;
  },

  setActiveMirror: async (mirrorUrl: string): Promise<void> => {
    const s = await api.getSettings();
    s.active_mirror = mirrorUrl;
    await api.updateSettings(s);
  },

  openCaptchaWindow: async (mirrorUrl?: string): Promise<void> => {
    window.open(mirrorUrl || ENEYIDA_BASE, "_blank");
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
        sources.searchMedia(q)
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
