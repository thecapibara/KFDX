import {
  SyncEngine,
  type SyncBookmark,
  type SyncEpisodeProgress,
  type SyncNamespace,
  type SyncSnapshot,
  type SyncWatchProgress,
} from "@kfdx/sync-core";

export interface DesktopSyncStorageApi {
  getBookmarks: (category?: string) => Promise<SyncBookmark[]>;
  toggleBookmark: (bookmark: SyncBookmark) => Promise<boolean>;
  getContinueWatching: (limit?: number) => Promise<SyncWatchProgress[]>;
  saveWatchProgress: (progress: SyncWatchProgress) => Promise<void>;
  deleteWatchProgress: (mediaId: string) => Promise<boolean>;
  getEpisodeProgress: (mediaId: string) => Promise<SyncEpisodeProgress[]>;
}

interface Tombstones {
  deleted_bookmarks: Record<string, number>;
  deleted_progress: Record<string, number>;
}

function readTombstones(key: string): Tombstones {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Tombstones>;
      return {
        deleted_bookmarks: parsed.deleted_bookmarks || {},
        deleted_progress: parsed.deleted_progress || {},
      };
    }
  } catch {}
  return { deleted_bookmarks: {}, deleted_progress: {} };
}

function writeTombstones(key: string, t: Tombstones): void {
  try {
    localStorage.setItem(key, JSON.stringify(t));
  } catch {}
}

export interface DesktopSyncController {
  engine: SyncEngine;
  isApplyingRemote: () => boolean;
  recordBookmarkChange: (mediaId: string, removed: boolean) => void;
  recordProgressSaved: (mediaId: string) => void;
  recordProgressDeleted: (mediaId: string) => void;
}

export function createDesktopSyncController(opts: {
  storagePrefix: string;
  namespace: SyncNamespace;
  api: DesktopSyncStorageApi;
  onDataMerged?: () => void;
}): DesktopSyncController {
  const tKey = `${opts.storagePrefix}_sync_tombstones`;
  let applyingRemote = false;

  const engine = new SyncEngine({
    storagePrefix: opts.storagePrefix,
    namespace: opts.namespace,
    readLocal: async (): Promise<SyncSnapshot> => {
      const bookmarks = await opts.api.getBookmarks("all");
      const progress = await opts.api.getContinueWatching(60);
      const episodes: Record<string, SyncEpisodeProgress[]> = {};
      for (const p of progress) {
        if (p.season != null || p.episode != null || p.media_type === "series") {
          try {
            const list = await opts.api.getEpisodeProgress(p.media_id);
            if (list.length > 0) episodes[p.media_id] = list;
          } catch {}
        }
      }
      const tombstones = readTombstones(tKey);
      return {
        v: 1,
        updated_at: Math.floor(Date.now() / 1000),
        bookmarks,
        progress,
        episodes,
        deleted_bookmarks: tombstones.deleted_bookmarks,
        deleted_progress: tombstones.deleted_progress,
      };
    },
    writeLocal: async (merged: SyncSnapshot): Promise<void> => {
      applyingRemote = true;
      try {
        // 1. Reconcile bookmarks safely around Rust's toggle_bookmark semantics
        const currentBmList = await opts.api.getBookmarks("all");
        const currentBmMap = new Map<string, SyncBookmark>();
        for (const b of currentBmList) currentBmMap.set(b.media_id, b);
        const mergedBmIds = new Set<string>();

        for (const bm of merged.bookmarks) {
          mergedBmIds.add(bm.media_id);
          const local = currentBmMap.get(bm.media_id);
          if (!local || local.category !== bm.category) {
            await opts.api.toggleBookmark(bm);
          }
        }
        for (const [id, localBm] of currentBmMap.entries()) {
          if (!mergedBmIds.has(id)) {
            await opts.api.toggleBookmark(localBm);
          }
        }

        // 2. Reconcile watch progress & episode progress
        const currentProgList = await opts.api.getContinueWatching(60);
        const currentProgMap = new Map<string, SyncWatchProgress>();
        for (const p of currentProgList) currentProgMap.set(p.media_id, p);
        const mergedProgIds = new Set<string>();

        for (const prog of merged.progress) {
          mergedProgIds.add(prog.media_id);
          const mergedEps = merged.episodes[prog.media_id] || [];
          const localEps =
            mergedEps.length > 0 ? await opts.api.getEpisodeProgress(prog.media_id) : [];
          const localEpMap = new Map<string, SyncEpisodeProgress>();
          for (const e of localEps) localEpMap.set(`${e.season}:${e.episode}`, e);

          for (const ep of mergedEps) {
            if (ep.season === prog.season && ep.episode === prog.episode) continue;
            const localEp = localEpMap.get(`${ep.season}:${ep.episode}`);
            if (!localEp || (ep.updated_at || 0) > (localEp.updated_at || 0)) {
              await opts.api.saveWatchProgress({
                ...prog,
                season: ep.season,
                episode: ep.episode,
                position_sec: ep.position_sec,
                duration_sec: ep.duration_sec,
                updated_at: ep.updated_at,
              });
            }
          }

          const localProg = currentProgMap.get(prog.media_id);
          const changed =
            !localProg ||
            (prog.updated_at || 0) > (localProg.updated_at || 0) ||
            Math.round((prog.position_sec || 0) * 10) !==
              Math.round((localProg.position_sec || 0) * 10) ||
            prog.season !== localProg.season ||
            prog.episode !== localProg.episode;
          if (changed) {
            await opts.api.saveWatchProgress(prog);
          }
        }

        for (const [id] of currentProgMap.entries()) {
          if (!mergedProgIds.has(id)) {
            await opts.api.deleteWatchProgress(id);
          }
        }

        writeTombstones(tKey, {
          deleted_bookmarks: merged.deleted_bookmarks || {},
          deleted_progress: merged.deleted_progress || {},
        });

        opts.onDataMerged?.();
      } finally {
        applyingRemote = false;
      }
    },
  });

  const setTombstone = (kind: "bookmark" | "progress", mediaId: string, removed: boolean) => {
    if (applyingRemote) return;
    const t = readTombstones(tKey);
    const map = kind === "bookmark" ? t.deleted_bookmarks : t.deleted_progress;
    if (removed) map[mediaId] = Math.floor(Date.now() / 1000);
    else delete map[mediaId];
    writeTombstones(tKey, t);
    engine.schedulePush();
  };

  return {
    engine,
    isApplyingRemote: () => applyingRemote,
    recordBookmarkChange: (mediaId, removed) => setTombstone("bookmark", mediaId, removed),
    recordProgressSaved: (mediaId) => setTombstone("progress", mediaId, false),
    recordProgressDeleted: (mediaId) => setTombstone("progress", mediaId, true),
  };
}
