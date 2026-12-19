export interface EpisodeTabLike {
  season_id: string;
  episode_id: string;
}

export interface WatchProgressLike {
  media_id: string;
  media_url: string;
  title: string;
  poster_url: string;
  media_type: string;
  translator_id?: string | null;
  season?: number | null;
  episode?: number | null;
}

export interface BookmarkLike {
  media_id: string;
  media_url: string;
  title: string;
  poster_url: string;
  media_type: string;
  category: string;
}

export interface MediaDetailsLike {
  id: string;
  translators?: { id: string; is_active?: boolean }[];
  episodes?: EpisodeTabLike[];
}

export interface EpisodesDataLike {
  episodes?: EpisodeTabLike[];
}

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

export interface EpisodeTrackerConfig {
  storageKey: string;
  concurrency?: number;
  requestDelayMs?: number;
  cooldownMs?: number;
  maxSeriesPerCheck?: number;
  getMediaDetails: (url: string) => Promise<MediaDetailsLike>;
  getEpisodes: (
    mediaId: string,
    translatorId: string,
    refererUrl: string
  ) => Promise<EpisodesDataLike>;
}

const DEFAULT_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const DEFAULT_MAX_SERIES_PER_CHECK = 12;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  episodes: EpisodeTabLike[]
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

export function createEpisodeTracker(config: EpisodeTrackerConfig) {
  const concurrency = Math.max(1, config.concurrency ?? 1);
  const requestDelayMs = Math.max(0, config.requestDelayMs ?? 0);
  const cooldownMs = config.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  const maxSeries = config.maxSeriesPerCheck ?? DEFAULT_MAX_SERIES_PER_CHECK;

  const listeners = new Set<() => void>();
  let memoryCache: Record<string, TrackedSeriesSnapshot> | null = null;
  let checkInFlight = false;

  const notifyListeners = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // ignore listener errors
      }
    }
  };

  const readStorage = (): Record<string, TrackedSeriesSnapshot> => {
    if (memoryCache) return memoryCache;
    if (typeof localStorage === "undefined") {
      memoryCache = {};
      return memoryCache;
    }
    try {
      const raw = localStorage.getItem(config.storageKey);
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
  };

  const writeStorage = (map: Record<string, TrackedSeriesSnapshot>): void => {
    memoryCache = map;
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.setItem(config.storageKey, JSON.stringify(map));
      } catch {
        // ignore quota errors
      }
    }
  };

  const buildCandidates = (
    continueWatching: WatchProgressLike[],
    bookmarks: BookmarkLike[]
  ): TrackerCandidate[] => {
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

    return out.slice(0, maxSeries);
  };

  const getTrackedSnapshots = (): Record<string, TrackedSeriesSnapshot> => ({
    ...readStorage(),
  });

  const getNewEpisodesMap = (): Record<string, TrackedSeriesSnapshot> => {
    const all = readStorage();
    const result: Record<string, TrackedSeriesSnapshot> = {};
    for (const [id, snap] of Object.entries(all)) {
      if (snap && snap.hasNew) {
        result[id] = snap;
      }
    }
    return result;
  };

  const acknowledgeNewEpisode = (mediaId: string): void => {
    if (!mediaId) return;
    const current = readStorage();
    const existing = current[mediaId];
    if (!existing || !existing.hasNew) return;
    writeStorage({
      ...current,
      [mediaId]: {
        ...existing,
        hasNew: false,
        newCount: 0,
        newLabel: "",
      },
    });
    notifyListeners();
  };

  const __resetEpisodeTrackerForTests = (): void => {
    memoryCache = null;
    if (typeof localStorage !== "undefined") {
      try {
        localStorage.removeItem(config.storageKey);
      } catch {
        // ignore
      }
    }
    notifyListeners();
  };

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const checkTrackedSeriesForNewEpisodes = async (
    continueWatching: WatchProgressLike[],
    bookmarks: BookmarkLike[],
    options?: { force?: boolean }
  ): Promise<NewEpisodeAlert[]> => {
    if (checkInFlight) return [];
    checkInFlight = true;

    try {
      const now = Date.now();
      const snapshots = { ...readStorage() };
      const candidates = buildCandidates(continueWatching, bookmarks).filter(
        (c) => {
          if (options?.force) return true;
          const prev = snapshots[c.mediaId];
          return !prev || now - prev.checkedAt >= cooldownMs;
        }
      );

      if (candidates.length === 0) return [];

      const alerts: NewEpisodeAlert[] = [];
      let cursor = 0;
      let changed = false;

      const worker = async () => {
        while (cursor < candidates.length) {
          const idx = cursor++;
          const candidate = candidates[idx];
          if (idx > 0 && requestDelayMs > 0) {
            await sleep(requestDelayMs);
          }
          try {
            const details = await config.getMediaDetails(candidate.mediaUrl);
            let episodes = details.episodes || [];

            if (candidate.translatorId && details.translators?.length) {
              const active = details.translators.find((t) => t.is_active);
              const hasSavedTranslator = details.translators.some(
                (t) => t.id === candidate.translatorId
              );
              if (hasSavedTranslator && active?.id !== candidate.translatorId) {
                const epData = await config.getEpisodes(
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
        { length: Math.min(concurrency, candidates.length) },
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
  };

  return {
    getTrackedSnapshots,
    getNewEpisodesMap,
    acknowledgeNewEpisode,
    __resetEpisodeTrackerForTests,
    checkTrackedSeriesForNewEpisodes,
    subscribe,
  };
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
        new Notification(title, {
          body,
          icon: alerts[0].posterUrl || undefined,
        });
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
