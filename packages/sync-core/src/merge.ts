/**
 * Deterministic LWW + tombstone merge engine for KFDX Sync snapshots.
 */

export interface SyncBookmark {
  media_id: string;
  media_url: string;
  title: string;
  poster_url: string;
  media_type: string;
  year_info?: string | null;
  rating?: string | null;
  category: string;
  added_at: number;
  awaiting_release?: boolean;
}

export interface SyncWatchProgress {
  media_id: string;
  media_url: string;
  title: string;
  orig_title?: string | null;
  poster_url: string;
  media_type: string;
  translator_id?: string | null;
  translator_name?: string | null;
  season?: number | null;
  episode?: number | null;
  position_sec: number;
  duration_sec: number;
  updated_at: number;
}

export interface SyncEpisodeProgress {
  media_id: string;
  season: number;
  episode: number;
  position_sec: number;
  duration_sec: number;
  updated_at: number;
}

export interface SyncSnapshot {
  v: 1;
  updated_at: number;
  bookmarks: SyncBookmark[];
  progress: SyncWatchProgress[];
  episodes: Record<string, SyncEpisodeProgress[]>;
  deleted_bookmarks: Record<string, number>;
  deleted_progress: Record<string, number>;
}

const TOMBSTONE_MAX_AGE_SEC = 90 * 86400; // 90 days
const PROGRESS_MAX_ITEMS = 60;

export function createEmptySnapshot(): SyncSnapshot {
  return {
    v: 1,
    updated_at: 0,
    bookmarks: [],
    progress: [],
    episodes: {},
    deleted_bookmarks: {},
    deleted_progress: {},
  };
}

function mergeTombstones(
  a: Record<string, number> | undefined,
  b: Record<string, number> | undefined,
  minKeepTs: number
): Record<string, number> {
  const out: Record<string, number> = {};
  const addFrom = (src: Record<string, number> | undefined) => {
    if (!src) return;
    for (const key of Object.keys(src)) {
      const ts = Number(src[key]) || 0;
      if (ts < minKeepTs) continue;
      if (!out[key] || ts > out[key]) {
        out[key] = ts;
      }
    }
  };
  addFrom(a);
  addFrom(b);
  return out;
}

export function mergeSnapshots(
  local: SyncSnapshot,
  remote: SyncSnapshot,
  nowSec = Math.floor(Date.now() / 1000)
): SyncSnapshot {
  const minKeepTs = Math.max(0, nowSec - TOMBSTONE_MAX_AGE_SEC);
  const deletedBookmarks = mergeTombstones(
    local.deleted_bookmarks,
    remote.deleted_bookmarks,
    minKeepTs
  );
  const deletedProgress = mergeTombstones(
    local.deleted_progress,
    remote.deleted_progress,
    minKeepTs
  );

  // Merge bookmarks (LWW by added_at, tie -> local)
  const bmMap = new Map<string, SyncBookmark>();
  const applyBm = (bm: SyncBookmark, isRemote: boolean) => {
    if (!bm || !bm.media_id) return;
    const prev = bmMap.get(bm.media_id);
    if (!prev) {
      bmMap.set(bm.media_id, bm);
      return;
    }
    const prevTs = prev.added_at || 0;
    const nextTs = bm.added_at || 0;
    if (nextTs > prevTs) {
      bmMap.set(bm.media_id, bm);
    } else if (nextTs === prevTs && !isRemote) {
      bmMap.set(bm.media_id, bm);
    }
  };
  for (const bm of local.bookmarks || []) applyBm(bm, false);
  for (const bm of remote.bookmarks || []) applyBm(bm, true);

  const bookmarks: SyncBookmark[] = [];
  bmMap.forEach((bm, id) => {
    const delTs = deletedBookmarks[id] || 0;
    if (delTs >= (bm.added_at || 0)) return;
    bookmarks.push(bm);
  });
  bookmarks.sort((a, b) => (b.added_at || 0) - (a.added_at || 0));

  // Merge watch progress (LWW by updated_at, tie -> higher position_sec)
  const progMap = new Map<string, SyncWatchProgress>();
  const applyProg = (p: SyncWatchProgress) => {
    if (!p || !p.media_id) return;
    const prev = progMap.get(p.media_id);
    if (!prev) {
      progMap.set(p.media_id, p);
      return;
    }
    const prevTs = prev.updated_at || 0;
    const nextTs = p.updated_at || 0;
    if (nextTs > prevTs || (nextTs === prevTs && (p.position_sec || 0) > (prev.position_sec || 0))) {
      progMap.set(p.media_id, p);
    }
  };
  for (const p of local.progress || []) applyProg(p);
  for (const p of remote.progress || []) applyProg(p);

  const progress: SyncWatchProgress[] = [];
  progMap.forEach((p, id) => {
    const delTs = deletedProgress[id] || 0;
    if (delTs >= (p.updated_at || 0)) return;
    progress.push(p);
  });
  progress.sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  const cappedProgress = progress.slice(0, PROGRESS_MAX_ITEMS);

  // Merge episode progress per media_id and season:episode
  const epMaps = new Map<string, Map<string, SyncEpisodeProgress>>();
  const applyEpMap = (src: Record<string, SyncEpisodeProgress[]> | undefined) => {
    if (!src) return;
    for (const mediaId of Object.keys(src)) {
      const list = src[mediaId];
      if (!Array.isArray(list)) continue;
      let inner = epMaps.get(mediaId);
      if (!inner) {
        inner = new Map<string, SyncEpisodeProgress>();
        epMaps.set(mediaId, inner);
      }
      for (const ep of list) {
        if (!ep) continue;
        const key = `${ep.season}:${ep.episode}`;
        const prev = inner.get(key);
        if (
          !prev ||
          (ep.updated_at || 0) > (prev.updated_at || 0) ||
          ((ep.updated_at || 0) === (prev.updated_at || 0) &&
            (ep.position_sec || 0) > (prev.position_sec || 0))
        ) {
          inner.set(key, { ...ep, media_id: mediaId });
        }
      }
    }
  };
  applyEpMap(local.episodes);
  applyEpMap(remote.episodes);

  const episodes: Record<string, SyncEpisodeProgress[]> = {};
  epMaps.forEach((inner, mediaId) => {
    const delTs = deletedProgress[mediaId] || 0;
    const list: SyncEpisodeProgress[] = [];
    inner.forEach((ep) => {
      if ((ep.updated_at || 0) <= delTs) return;
      list.push(ep);
    });
    if (list.length > 0) {
      list.sort((a, b) => a.season - b.season || a.episode - b.episode);
      episodes[mediaId] = list;
    }
  });

  return {
    v: 1,
    updated_at: Math.max(local.updated_at || 0, remote.updated_at || 0, nowSec),
    bookmarks,
    progress: cappedProgress,
    episodes,
    deleted_bookmarks: deletedBookmarks,
    deleted_progress: deletedProgress,
  };
}

function canonicalizeRecord(rec: Record<string, number> | undefined): string {
  if (!rec) return "{}";
  const keys = Object.keys(rec).sort();
  return JSON.stringify(keys.map((k) => [k, rec[k]]));
}

/** Deterministic equality check ignoring top-level `updated_at`. */
export function snapshotsEqual(a: SyncSnapshot, b: SyncSnapshot): boolean {
  const normBookmarks = (list: SyncBookmark[]) =>
    JSON.stringify(
      (list || [])
        .slice()
        .sort((x, y) => x.media_id.localeCompare(y.media_id))
        .map((x) => [x.media_id, x.category, x.added_at, x.awaiting_release ? 1 : 0])
    );

  const normProgress = (list: SyncWatchProgress[]) =>
    JSON.stringify(
      (list || [])
        .slice()
        .sort((x, y) => x.media_id.localeCompare(y.media_id))
        .map((x) => [
          x.media_id,
          x.season ?? null,
          x.episode ?? null,
          Math.round((x.position_sec || 0) * 10),
          Math.round((x.duration_sec || 0) * 10),
          x.updated_at || 0,
        ])
    );

  const normEpisodes = (src: Record<string, SyncEpisodeProgress[]> | undefined) => {
    if (!src) return "[]";
    const keys = Object.keys(src).sort();
    return JSON.stringify(
      keys.map((k) => [
        k,
        (src[k] || [])
          .slice()
          .sort((x, y) => x.season - y.season || x.episode - y.episode)
          .map((e) => [
            e.season,
            e.episode,
            Math.round((e.position_sec || 0) * 10),
            Math.round((e.duration_sec || 0) * 10),
            e.updated_at || 0,
          ]),
      ])
    );
  };

  return (
    normBookmarks(a.bookmarks) === normBookmarks(b.bookmarks) &&
    normProgress(a.progress) === normProgress(b.progress) &&
    normEpisodes(a.episodes) === normEpisodes(b.episodes) &&
    canonicalizeRecord(a.deleted_bookmarks) === canonicalizeRecord(b.deleted_bookmarks) &&
    canonicalizeRecord(a.deleted_progress) === canonicalizeRecord(b.deleted_progress)
  );
}
