import {
  SyncEngine,
  browserFetchAdapter,
  type SyncEpisodeProgress,
  type SyncHttpRequest,
  type SyncNamespace,
  type SyncSnapshot,
} from "@kfdx/sync-core";
import type { Bookmark, EpisodeProgress, WatchProgress } from "@kfdx/tv-core";
import { getTvShellConfig } from "../config";
import { platform } from "../platform";

interface Tombstones {
  deleted_bookmarks: Record<string, number>;
  deleted_progress: Record<string, number>;
}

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

let singletonEngine: SyncEngine | null = null;
let singletonPrefix = "";
let onMergedListener: (() => void) | null = null;

export function setTvSyncMergedListener(fn: (() => void) | null): void {
  onMergedListener = fn;
}

function tombstonesKey(prefix: string): string {
  return `${prefix}_sync_tombstones`;
}

export function recordTvSyncTombstone(
  kind: "bookmark" | "progress",
  mediaId: string,
  deleted: boolean
): void {
  const prefix = getTvShellConfig().storagePrefix || "udx";
  const key = tombstonesKey(prefix);
  const t = readJson<Tombstones>(key, { deleted_bookmarks: {}, deleted_progress: {} });
  const map = kind === "bookmark" ? t.deleted_bookmarks : t.deleted_progress;
  if (deleted) {
    map[mediaId] = Math.floor(Date.now() / 1000);
  } else {
    delete map[mediaId];
  }
  writeJson(key, t);
}

function readLocalTvSnapshot(prefix: string): SyncSnapshot {
  const bookmarks = readJson<Bookmark[]>(`${prefix}_bookmarks`, []);
  const progress = readJson<WatchProgress[]>(`${prefix}_watch_progress`, []);
  const episodes: Record<string, SyncEpisodeProgress[]> = {};

  const epPrefix = `${prefix}_episode_progress_`;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(epPrefix)) continue;
      const mediaId = k.slice(epPrefix.length);
      const list = readJson<EpisodeProgress[]>(k, []);
      if (Array.isArray(list) && list.length > 0) {
        episodes[mediaId] = list;
      }
    }
  } catch {}

  const tombstones = readJson<Tombstones>(tombstonesKey(prefix), {
    deleted_bookmarks: {},
    deleted_progress: {},
  });

  return {
    v: 1,
    updated_at: Math.floor(Date.now() / 1000),
    bookmarks: Array.isArray(bookmarks) ? bookmarks : [],
    progress: Array.isArray(progress) ? progress : [],
    episodes,
    deleted_bookmarks: tombstones.deleted_bookmarks || {},
    deleted_progress: tombstones.deleted_progress || {},
  };
}

function writeLocalTvSnapshot(prefix: string, merged: SyncSnapshot): void {
  writeJson(`${prefix}_bookmarks`, merged.bookmarks);
  writeJson(`${prefix}_watch_progress`, merged.progress.slice(0, 50));

  const epPrefix = `${prefix}_episode_progress_`;
  const activeEpIds = new Set(Object.keys(merged.episodes || {}));
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(epPrefix) && !activeEpIds.has(k.slice(epPrefix.length))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) localStorage.removeItem(k);
  } catch {}

  for (const mediaId of Object.keys(merged.episodes || {})) {
    writeJson(`${epPrefix}${mediaId}`, merged.episodes[mediaId]);
  }

  writeJson(tombstonesKey(prefix), {
    deleted_bookmarks: merged.deleted_bookmarks || {},
    deleted_progress: merged.deleted_progress || {},
  });

  if (onMergedListener) onMergedListener();
}

export function getTvSyncEngine(): SyncEngine {
  const prefix = getTvShellConfig().storagePrefix || "udx";
  if (singletonEngine && singletonPrefix === prefix) return singletonEngine;

  const namespace: SyncNamespace = prefix.startsWith("rdx") ? "rdx" : "udx";
  singletonPrefix = prefix;
  singletonEngine = new SyncEngine({
    storagePrefix: prefix,
    namespace,
    http: async (req: SyncHttpRequest) => {
      if (req.url.startsWith("/")) {
        return browserFetchAdapter(req);
      }
      const res = await platform.http.request({
        url: req.url,
        method: req.method,
        headers: req.headers,
        body: req.body,
        timeoutMs: req.timeoutMs,
      });
      return { ok: res.ok, status: res.status, text: res.text };
    },
    readLocal: async () => readLocalTvSnapshot(prefix),
    writeLocal: async (merged) => {
      writeLocalTvSnapshot(prefix, merged);
    },
  });
  return singletonEngine;
}
