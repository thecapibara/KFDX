import { useEffect, useState } from "react";
import type { Bookmark, EpisodeTab, WatchProgress } from "../types";
import { api } from "./api";

const STORAGE_KEY = "rdx_episode_tracker_v1";
const CHECK_COOLDOWN_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_SERIES_PER_CHECK = 12;
const CONCURRENCY = 2;

export interface TrackedSeriesSnapshot {
  mediaId: string;
  mediaUrl: string;
  title: string;
  posterUrl: string;
  mediaType: string;
  totalEpisodes: number;
  latestSeason: number;
  latestEpisode: number;
  latestLabel: string;
  checkedAt: number;
  hasNew: boolean;
  newCount: number;
  newLabel: string;
}

export interface NewEpisodeAlert {
  mediaId: string;
  mediaUrl: string;
  title: string;
  posterUrl: string;
  mediaType: string;
  latestLabel: string;
  newCount: number;
}

export interface EpisodeSummary {
  totalEpisodes: number;
  latestSeason: number;
  latestEpisode: number;
  latestLabel: string;
}

interface TrackerCandidate {
  mediaId: string;
  mediaUrl: string;
  title: string;
  posterUrl: string;
  mediaType: string;
  translatorId?: string | null;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let memoryCache: Record<string, TrackedSeriesSnapshot> | null = null;

function notifyListeners(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  }
}

function readStorage(): Record<string, TrackedSeriesSnapshot> {
  if (memoryCache) return memoryCache;
  if (typeof localStorage === "undefined") {
    memoryCache = {};
    return memoryCache;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      memoryCache = {};
      return memoryCache;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      memoryCache = parsed as Record<string, TrackedSeriesSnapshot>;
      return memoryCache;
    }
  } catch {
    // ignore corrupt storage
  }
  memoryCache = {};
  return memoryCache;
}

function writeStorage(map: Record<string, TrackedSeriesSnapshot>): void {
  memoryCache = map;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
    } catch {
      // ignore quota errors
    }
  }
}

function parseLeadingNumber(val: string | undefined): number {
  if (!val) return 0;
  const m = val.match(/\d+/);
  return m ? Number.parseInt(m[0], 10) : 0;
}

export function isTrackableSeriesType(
  mediaType: string,
  season?: number | null,
  episode?: number | null
): boolean {
  if (season != null || episode != null) return true;
  const t = (mediaType || "").toLowerCase();
  return (
    t.includes("series") ||
    t.includes("serial") ||
    t.includes("animation") ||
    t.includes("anime") ||
    t.includes("серіал") ||
    t.includes("мультсеріал") ||
    t.includes("аніме")
  );
}

export function summarizeEpisodes(
  episodes: Pick<EpisodeTab, "season_id" | "episode_id">[]
): EpisodeSummary | null {
  if (!episodes || episodes.length === 0) return null;

  let latestSeason = 0;
  let latestEpisode = 0;

  for (const ep of episodes) {
    const s = parseLeadingNumber(ep.season_id);
    const e = parseLeadingNumber(ep.episode_id);
    if (s > latestSeason || (s === latestSeason && e > latestEpisode)) {
      latestSeason = s;
      latestEpisode = e;
    }
  }

  const latestLabel =
    latestSeason > 0
      ? `S${String(latestSeason).padStart(2, "0")}E${String(latestEpisode).padStart(2, "0")}`
      : `E${String(latestEpisode || episodes.length).padStart(2, "0")}`;

  return {
    totalEpisodes: episodes.length,
    latestSeason,
    latestEpisode,
    latestLabel,
  };
}

export function evaluateSeriesSnapshot(
  prev: TrackedSeriesSnapshot | undefined,
  candidate: Omit<TrackerCandidate, "translatorId">,
  summary: EpisodeSummary,
  now: number
): { snapshot: TrackedSeriesSnapshot; isNewDiscovery: boolean } {
  if (!prev) {
    return {
      snapshot: {
        mediaId: candidate.mediaId,
        mediaUrl: candidate.mediaUrl,
        title: candidate.title,
        posterUrl: candidate.posterUrl,
        mediaType: candidate.mediaType,
        totalEpisodes: summary.totalEpisodes,
        latestSeason: summary.latestSeason,
        latestEpisode: summary.latestEpisode,
        latestLabel: summary.latestLabel,
        checkedAt: now,
        hasNew: false,
        newCount: 0,
        newLabel: "",
      },
      isNewDiscovery: false,
    };
  }

  const hasMoreEpisodes = summary.totalEpisodes > prev.totalEpisodes;
  const hasNewerEpisode =
    summary.latestSeason > prev.latestSeason ||
    (summary.latestSeason === prev.latestSeason &&
      summary.latestEpisode > prev.latestEpisode);

  if (hasMoreEpisodes || hasNewerEpisode) {
    const delta = Math.max(1, summary.totalEpisodes - prev.totalEpisodes);
    return {
      snapshot: {
        mediaId: candidate.mediaId,
        mediaUrl: candidate.mediaUrl,
        title: candidate.title,
        posterUrl: candidate.posterUrl,
        mediaType: candidate.mediaType,
        totalEpisodes: summary.totalEpisodes,
        latestSeason: summary.latestSeason,
        latestEpisode: summary.latestEpisode,
        latestLabel: summary.latestLabel,
        checkedAt: now,
        hasNew: true,
        newCount: prev.hasNew ? prev.newCount + delta : delta,
        newLabel: summary.latestLabel,
      },
      isNewDiscovery: true,
    };
  }

  return {
    snapshot: {
      ...prev,
      mediaUrl: candidate.mediaUrl,
      title: candidate.title,
      posterUrl: candidate.posterUrl || prev.posterUrl,
      mediaType: candidate.mediaType || prev.mediaType,
      checkedAt: now,
    },
    isNewDiscovery: false,
  };
}

export function getTrackedSnapshots(): Record<string, TrackedSeriesSnapshot> {
  return { ...readStorage() };
}

export function getNewEpisodesMap(): Record<string, TrackedSeriesSnapshot> {
  const all = readStorage();
  const result: Record<string, TrackedSeriesSnapshot> = {};
  for (const [id, snap] of Object.entries(all)) {
    if (snap && snap.hasNew) {
      result[id] = snap;
    }
  }
  return result;
}

export function acknowledgeNewEpisode(mediaId: string): void {
  if (!mediaId) return;
  const current = readStorage();
  const existing = current[mediaId];
  if (!existing || !existing.hasNew) return;
  const next = {
    ...current,
    [mediaId]: {
      ...existing,
      hasNew: false,
      newCount: 0,
      newLabel: "",
    },
  };
  writeStorage(next);
  notifyListeners();
}

export function __resetEpisodeTrackerForTests(): void {
  memoryCache = null;
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  notifyListeners();
}

export function useNewEpisodesMap(): Record<string, TrackedSeriesSnapshot> {
  const [map, setMap] = useState<Record<string, TrackedSeriesSnapshot>>(() =>
    getNewEpisodesMap()
  );

  useEffect(() => {
    const sync = () => setMap(getNewEpisodesMap());
    listeners.add(sync);
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return map;
}

function buildCandidates(
  continueWatching: WatchProgress[],
  bookmarks: Bookmark[]
): TrackerCandidate[] {
  const seen = new Set<string>();
  const out: TrackerCandidate[] = [];

  for (const cw of continueWatching) {
    if (!cw.media_id || !cw.media_url || seen.has(cw.media_id)) continue;
    if (!isTrackableSeriesType(cw.media_type, cw.season, cw.episode)) continue;
    seen.add(cw.media_id);
    out.push({
      mediaId: cw.media_id,
      mediaUrl: cw.media_url,
      title: cw.title,
      posterUrl: cw.poster_url,
      mediaType: cw.media_type,
      translatorId: cw.translator_id,
    });
  }

  for (const bm of bookmarks) {
    if (!bm.media_id || !bm.media_url || seen.has(bm.media_id)) continue;
    if (bm.category === "completed") continue;
    if (!isTrackableSeriesType(bm.media_type)) continue;
    seen.add(bm.media_id);
    out.push({
      mediaId: bm.media_id,
      mediaUrl: bm.media_url,
      title: bm.title,
      posterUrl: bm.poster_url,
      mediaType: bm.media_type,
      translatorId: null,
    });
  }

  return out.slice(0, MAX_SERIES_PER_CHECK);
}

let checkInFlight = false;

export async function checkTrackedSeriesForNewEpisodes(
  continueWatching: WatchProgress[],
  bookmarks: Bookmark[],
  options?: { force?: boolean }
): Promise<NewEpisodeAlert[]> {
  if (checkInFlight) return [];
  checkInFlight = true;

  try {
    const now = Date.now();
    const snapshots = { ...readStorage() };
    const candidates = buildCandidates(continueWatching, bookmarks).filter((c) => {
      if (options?.force) return true;
      const prev = snapshots[c.mediaId];
      return !prev || now - prev.checkedAt >= CHECK_COOLDOWN_MS;
    });

    if (candidates.length === 0) return [];

    const alerts: NewEpisodeAlert[] = [];
    let cursor = 0;
    let changed = false;

    const worker = async () => {
      while (cursor < candidates.length) {
        const idx = cursor++;
        const candidate = candidates[idx];
        try {
          const details = await api.getMediaDetails(candidate.mediaUrl);
          let episodes = details.episodes || [];

          if (candidate.translatorId && details.translators?.length) {
            const active = details.translators.find((t) => t.is_active);
            const hasSavedTranslator = details.translators.some(
              (t) => t.id === candidate.translatorId
            );
            if (hasSavedTranslator && active?.id !== candidate.translatorId) {
              const epData = await api.getEpisodes(
                details.id,
                candidate.translatorId,
                candidate.mediaUrl
              );
              if (epData.episodes && epData.episodes.length > 0) {
                episodes = epData.episodes;
              }
            }
          }

          const summary = summarizeEpisodes(episodes);
          if (!summary) continue;

          const { snapshot, isNewDiscovery } = evaluateSeriesSnapshot(
            snapshots[candidate.mediaId],
            candidate,
            summary,
            Date.now()
          );
          snapshots[candidate.mediaId] = snapshot;
          changed = true;

          if (isNewDiscovery) {
            alerts.push({
              mediaId: snapshot.mediaId,
              mediaUrl: snapshot.mediaUrl,
              title: snapshot.title,
              posterUrl: snapshot.posterUrl,
              mediaType: snapshot.mediaType,
              latestLabel: snapshot.latestLabel,
              newCount: snapshot.newCount,
            });
          }
        } catch (err) {
          console.warn(
            `[episodeTracker] Failed to check "${candidate.title}":`,
            err
          );
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(CONCURRENCY, candidates.length) },
      () => worker()
    );
    await Promise.all(workers);

    if (changed) {
      writeStorage(snapshots);
      notifyListeners();
    }

    return alerts;
  } finally {
    checkInFlight = false;
  }
}

export function sendNewEpisodeOsNotification(alerts: NewEpisodeAlert[]): void {
  if (!alerts.length) return;
  try {
    if (typeof Notification === "undefined") return;
    const title =
      alerts.length === 1
        ? `Нова серія: ${alerts[0].title}`
        : `Нові серії (${alerts.length})`;
    const body =
      alerts.length === 1
        ? `Доступно ${alerts[0].latestLabel}`
        : alerts
            .slice(0, 3)
            .map((a) => `${a.title} (${a.latestLabel})`)
            .join(", ");

    const show = () => {
      try {
        new Notification(title, { body, icon: alerts[0].posterUrl || undefined });
      } catch {
        // ignore unsupported webview notification errors
      }
    };

    if (Notification.permission === "granted") {
      show();
    } else if (Notification.permission === "default") {
      Notification.requestPermission()
        .then((perm) => {
          if (perm === "granted") show();
        })
        .catch(() => {});
    }
  } catch {
    // ignore environments without Notification API
  }
}
