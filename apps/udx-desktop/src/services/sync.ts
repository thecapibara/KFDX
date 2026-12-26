import { createDesktopSyncController } from "@kfdx/desktop-core";
import { api } from "./api";

let onMerged: (() => void) | null = null;
export function setDesktopSyncMergedListener(fn: (() => void) | null): void {
  onMerged = fn;
}

export const desktopSync = createDesktopSyncController({
  storagePrefix: "udx",
  namespace: "udx",
  api: {
    getBookmarks: (category) => api.getBookmarks(category),
    toggleBookmark: (bm) =>
      api.toggleBookmark({
        ...bm,
        year_info: bm.year_info ?? null,
        rating: bm.rating ?? null,
      }),
    getContinueWatching: (limit) => api.getContinueWatching(limit),
    saveWatchProgress: (p) =>
      api.saveWatchProgress({
        ...p,
        orig_title: p.orig_title ?? null,
        translator_id: p.translator_id ?? null,
        translator_name: p.translator_name ?? null,
        season: p.season ?? null,
        episode: p.episode ?? null,
      }),
    deleteWatchProgress: (mediaId) => api.deleteWatchProgress(mediaId),
    getEpisodeProgress: (mediaId) => api.getEpisodeProgress(mediaId),
  },
  onDataMerged: () => {
    onMerged?.();
  },
});
