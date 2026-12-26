import {
  getBackdrop as tmdbGetBackdrop,
  type Bookmark,
  type EpisodeProgress,
  type EpisodesData,
  type MediaCard,
  type MediaDetails,
  type MirrorStatus,
  type SearchItem,
  type SmartRotationResult,
  type SourceStatus,
  type StreamData,
  type WatchProgress,
} from "@kfdx/tv-core";
import { mobileStorageKey } from "@kfdx/mobile-shell";
import { tizenRezka } from "@rdx-providers/tizenRezka";

export const PRESET_MIRRORS = [
  "https://rezka-tv.org",
  "https://hdrezka.me",
  "https://hdrezka.kim",
  "https://rezka.pub",
  "https://rezka.ag",
  "https://hdrezka.sh",
  "https://rezkify.com",
  "https://rezka-ua.org",
  "https://rezka-ua.tv",
  "https://hdrezka.club",
];

const progressKey = () => mobileStorageKey("watch_progress");
const episodeProgressKey = () => mobileStorageKey("episode_progress");
const bookmarksKey = () => mobileStorageKey("bookmarks");
const activeMirrorKey = () => mobileStorageKey("active_mirror");
const customMirrorsKey = () => mobileStorageKey("custom_mirrors");
const hidePremiumKey = () => mobileStorageKey("hide_premium");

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

export const mobileApi = {
  getActiveMirror: (): string => {
    try {
      return localStorage.getItem(activeMirrorKey()) || PRESET_MIRRORS[0];
    } catch {
      return PRESET_MIRRORS[0];
    }
  },

  setActiveMirror: (url: string): string => {
    const clean = url.trim().replace(/\/+$/, "");
    try {
      localStorage.setItem(activeMirrorKey(), clean);
    } catch {}
    return clean;
  },

  getCustomMirrors: (): string[] => readJson<string[]>(customMirrorsKey(), []),

  addCustomMirror: (url: string): string[] => {
    const clean = url.trim().replace(/\/+$/, "");
    if (!clean.startsWith("http")) return mobileApi.getCustomMirrors();
    const prev = mobileApi.getCustomMirrors().filter((m) => m !== clean);
    const next = [clean, ...prev];
    writeJson(customMirrorsKey(), next);
    return next;
  },

  removeCustomMirror: (url: string): string[] => {
    const next = mobileApi.getCustomMirrors().filter((m) => m !== url);
    writeJson(customMirrorsKey(), next);
    return next;
  },

  getAllMirrors: (): string[] => {
    const custom = mobileApi.getCustomMirrors();
    return Array.from(new Set([...custom, ...PRESET_MIRRORS]));
  },

  getHidePremium: (): boolean => {
    try {
      return localStorage.getItem(hidePremiumKey()) === "true";
    } catch {
      return false;
    }
  },

  setHidePremium: (hide: boolean): void => {
    try {
      localStorage.setItem(hidePremiumKey(), String(hide));
    } catch {}
  },

  checkAllMirrors: async (): Promise<MirrorStatus[]> => {
    const mirrors = mobileApi.getAllMirrors();
    return Promise.all(mirrors.map((m) => tizenRezka.checkMirrorStatus(m)));
  },

  smartSelectMirror: async (): Promise<SmartRotationResult> => {
    const statuses = await mobileApi.checkAllMirrors();
    const online = statuses
      .filter((s) => s.online && s.catalog_available !== false)
      .sort((a, b) => a.latency_ms - b.latency_ms);
    const cur = mobileApi.getActiveMirror();
    const best = online[0]?.mirror_url || cur;
    const switched = best !== cur && Boolean(online[0]);
    if (switched) mobileApi.setActiveMirror(best);
    return { selected_mirror: best, switched, statuses };
  },

  checkSourcesHealth: async (): Promise<SourceStatus[]> => {
    const statuses = await mobileApi.checkAllMirrors();
    return statuses.slice(0, 6).map((s) => ({
      id: s.mirror_url,
      name: s.mirror_url.replace(/^https?:\/\//, ""),
      url: s.mirror_url,
      online: s.online,
      latency_ms: s.latency_ms,
      status_message: s.status_message,
    }));
  },

  getHomeCatalog: (filter?: string, genre?: string, page = 1): Promise<MediaCard[]> =>
    tizenRezka.getHomeCatalog(mobileApi.getActiveMirror(), filter, genre, page),

  getCategoryCatalog: (
    category: string,
    genre?: string,
    filter?: string,
    page = 1
  ): Promise<MediaCard[]> =>
    tizenRezka.getCategoryCatalog(mobileApi.getActiveMirror(), category, genre, filter, page),

  searchMedia: (query: string): Promise<MediaCard[]> =>
    tizenRezka.searchMedia(mobileApi.getActiveMirror(), query),

  searchAutocomplete: (query: string): Promise<SearchItem[]> =>
    tizenRezka.searchAutocomplete(mobileApi.getActiveMirror(), query).catch(() => []),

  getMediaDetails: (url: string): Promise<MediaDetails> =>
    tizenRezka.getMediaDetails(mobileApi.getActiveMirror(), url),

  getEpisodes: (mediaId: string, _url: string, translatorId: string): Promise<EpisodesData> =>
    tizenRezka.getEpisodes(mobileApi.getActiveMirror(), mediaId, translatorId),

  getStream: (
    mediaId: string,
    _url: string,
    isSeries: boolean,
    translatorId?: string,
    season = 1,
    episode = 1
  ): Promise<StreamData> =>
    tizenRezka.getStream(
      mobileApi.getActiveMirror(),
      mediaId,
      isSeries,
      translatorId,
      season,
      episode
    ),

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

  exportUserDataJson: (): string =>
    JSON.stringify(
      {
        app: "rdx-mobile",
        exportedAt: new Date().toISOString(),
        activeMirror: mobileApi.getActiveMirror(),
        customMirrors: mobileApi.getCustomMirrors(),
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
        customMirrors?: string[];
      };
      if (Array.isArray(parsed.bookmarks)) writeJson(bookmarksKey(), parsed.bookmarks);
      if (Array.isArray(parsed.watchProgress)) writeJson(progressKey(), parsed.watchProgress);
      if (Array.isArray(parsed.episodeProgress))
        writeJson(episodeProgressKey(), parsed.episodeProgress);
      if (Array.isArray(parsed.customMirrors))
        writeJson(customMirrorsKey(), parsed.customMirrors);
      return true;
    } catch {
      return false;
    }
  },
};
