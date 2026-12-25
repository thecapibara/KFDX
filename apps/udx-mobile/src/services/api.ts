import {
  getBackdrop as tmdbGetBackdrop,
  type Bookmark,
  type MediaCard,
  type MediaDetails,
  type StreamData,
  type WatchProgress,
} from "@kfdx/tv-core";
import { sources } from "@udx-providers/index";

const PROGRESS_KEY = "udx_mobile_watch_progress";
const BOOKMARKS_KEY = "udx_mobile_bookmarks";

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
  getHomeCatalog: (filter?: string, genre?: string, page = 1): Promise<MediaCard[]> =>
    sources.getHomeCatalog(filter, genre, page),

  getCategoryCatalog: (
    category: string,
    genre?: string,
    filter?: string,
    page = 1
  ): Promise<MediaCard[]> => sources.getCategoryCatalog(category, genre, filter, page),

  searchMedia: (query: string): Promise<MediaCard[]> => sources.searchMedia(query),

  getMediaDetails: (url: string, altUrls?: string[]): Promise<MediaDetails> =>
    sources.getMediaDetails(url, altUrls),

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

  getWatchProgress: (): WatchProgress[] => readJson<WatchProgress[]>(PROGRESS_KEY, []),

  saveWatchProgress: (item: WatchProgress): void => {
    const prev = readJson<WatchProgress[]>(PROGRESS_KEY, []).filter(
      (p) => p.media_id !== item.media_id
    );
    writeJson(PROGRESS_KEY, [item, ...prev].slice(0, 50));
  },

  getBookmarks: (): Bookmark[] => readJson<Bookmark[]>(BOOKMARKS_KEY, []),

  toggleBookmark: (bookmark: Bookmark): Bookmark[] => {
    const prev = readJson<Bookmark[]>(BOOKMARKS_KEY, []);
    const exists = prev.some((b) => b.media_id === bookmark.media_id);
    const next = exists
      ? prev.filter((b) => b.media_id !== bookmark.media_id)
      : [bookmark, ...prev];
    writeJson(BOOKMARKS_KEY, next);
    return next;
  },
};
