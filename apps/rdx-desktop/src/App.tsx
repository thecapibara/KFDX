import { useState, useEffect, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { RefreshCw, AlertCircle } from "lucide-react";
import type {
  AppSettings,
  Bookmark,
  MediaCard as MediaCardType,
  MediaDetails,
  MirrorStatus,
  WatchProgress,
  DownloadItem,
  StreamData,
  Translator,
} from "./types";
import { api } from "./services/api";
import { desktopSync, setDesktopSyncMergedListener } from "./services/sync";
import { TopBar, type NavTab } from "./components/TopBar";
import { DesktopSideNavRail, DesktopTv2CategoryStrip } from "./components/DesktopTv2Navigation";
import { useLayoutMode } from "./services/theme";
import { HeroBanner } from "./components/HeroBanner";
import { Swimlane } from "./components/Swimlane";
import { ContinueWatchingSwimlane } from "./components/ContinueWatchingSwimlane";
import { MediaCard } from "./components/MediaCard";
import type { PlayerMode } from "./components/VideoPlayer";
import { CategoryFilterBar } from "./components/CategoryFilterBar";
import { CaptchaBanner, CaptchaToast } from "./components/CaptchaBanner";
import { useCaptchaBridge } from "./hooks/useCaptchaBridge";
import { playButtonClickSound } from "./services/sound";
import { convertFileSrc } from "@tauri-apps/api/core";
import { downloadsStore, OPEN_DOWNLOADS_EVENT } from "./services/downloadsStore";
import { checkForUpdates, type UpdateInfo } from "./services/updater";
import { resolveAppVersion } from "./services/version";
import {
  acknowledgeNewEpisode,
  checkTrackedSeriesForNewEpisodes,
  sendNewEpisodeOsNotification,
  type NewEpisodeAlert,
} from "./services/episodeTracker";

const VideoPlayer = lazy(() =>
  import("./components/VideoPlayer").then((m) => ({ default: m.VideoPlayer }))
);
const MediaDetailsModal = lazy(() =>
  import("./components/MediaDetailsModal").then((m) => ({ default: m.MediaDetailsModal }))
);
const MirrorModal = lazy(() =>
  import("./components/MirrorModal").then((m) => ({ default: m.MirrorModal }))
);
const DownloadsView = lazy(() =>
  import("./components/DownloadsView").then((m) => ({ default: m.DownloadsView }))
);
const SearchModal = lazy(() =>
  import("./components/SearchModal").then((m) => ({ default: m.SearchModal }))
);
const UpdateModal = lazy(() =>
  import("./components/UpdateModal").then((m) => ({ default: m.UpdateModal }))
);
const BookmarksView = lazy(() =>
  import("./components/BookmarksView").then((m) => ({ default: m.BookmarksView }))
);
const RandomPickerModal = lazy(() =>
  import("./components/RandomPickerModal").then((m) => ({ default: m.RandomPickerModal }))
);

export default function App() {
  // Navigation & Settings State
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const layoutMode = useLayoutMode();
  const isTv2Layout = layoutMode === "tv2";
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [mirrorStatus, setMirrorStatus] = useState<MirrorStatus | null>(null);

  // Catalog State
  const [minSplashDone, setMinSplashDone] = useState(false);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchProgress[]>([]);
  const [homeItems, setHomeItems] = useState<MediaCardType[]>([]);
  const [watchingHeroItems, setWatchingHeroItems] = useState<MediaCardType[]>([]);
  const [categoryItems, setCategoryItems] = useState<MediaCardType[]>([]);
  const [categoryPage, setCategoryPage] = useState<number>(1);
  const [activeSort, setActiveSort] = useState<string>("last");
  const [activeGenre, setActiveGenre] = useState<string | null>(null);

  // Modals State
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isRandomizerOpen, setIsRandomizerOpen] = useState(false);
  const [isMirrorModalOpen, setIsMirrorModalOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
  const [selectedMediaForDetails, setSelectedMediaForDetails] = useState<MediaCardType | null>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [releaseNotifications, setReleaseNotifications] = useState<Bookmark[]>([]);
  const [newEpisodeNotifications, setNewEpisodeNotifications] = useState<NewEpisodeAlert[]>([]);

  // Player State
  const [activePlayerDetails, setActivePlayerDetails] = useState<MediaDetails | null>(null);
  const [playerMode, setPlayerMode] = useState<PlayerMode>("full");
  const [activeTranslatorId, setActiveTranslatorId] = useState<string | undefined>();
  const [activeSeason, setActiveSeason] = useState<number | undefined>();
  const [activeEpisode, setActiveEpisode] = useState<number | undefined>();
  const [initialPositionSec, setInitialPositionSec] = useState<number>(0);

  // Bookmarks check state for current media
  const [isCurrentBookmarked, setIsCurrentBookmarked] = useState(false);
  const [bookmarksRefreshKey, setBookmarksRefreshKey] = useState(0);

  // Active Downloads Count State
  const [activeDownloadsCount, setActiveDownloadsCount] = useState(0);
  const activeDownloadsCountRef = useRef(0);
  activeDownloadsCountRef.current = activeDownloadsCount;

  // Listen to download progress & track active downloads count (throttled to avoid IPC flood)
  useEffect(() => {
    let isMounted = true;
    const unlisteners: (() => void)[] = [];
    let progressThrottleTimer: ReturnType<typeof setTimeout> | null = null;
    let lastCheckAt = 0;

    const checkActiveDownloads = async () => {
      lastCheckAt = performance.now();
      try {
        const items = await api.getDownloads();
        if (!isMounted) return;
        downloadsStore.updateFromItems(items);
        const active = items.filter(
          (i) => i.status === "downloading" || i.status === "queued"
        ).length;
        activeDownloadsCountRef.current = active;
        setActiveDownloadsCount(active);
      } catch {}
    };

    const scheduleThrottledCheck = () => {
      const elapsed = performance.now() - lastCheckAt;
      if (elapsed >= 1500) {
        if (progressThrottleTimer) {
          clearTimeout(progressThrottleTimer);
          progressThrottleTimer = null;
        }
        checkActiveDownloads();
      } else if (!progressThrottleTimer) {
        progressThrottleTimer = setTimeout(() => {
          progressThrottleTimer = null;
          if (isMounted) checkActiveDownloads();
        }, 1500 - elapsed);
      }
    };

    checkActiveDownloads();

    if (typeof window !== "undefined" && (window as any).__TAURI_INTERNALS__) {
      import("@tauri-apps/api/event").then(({ listen }) => {
        const bind = (eventName: string, handler: () => void) => {
          listen(eventName, handler).then((u) => {
            if (isMounted) {
              unlisteners.push(u);
            } else {
              u();
            }
          });
        };
        bind("download://progress", scheduleThrottledCheck);
        bind("download://complete", checkActiveDownloads);
        bind("download://reload", checkActiveDownloads);
      });
    }

    const interval = setInterval(() => {
      if (!document.hidden && activeDownloadsCountRef.current > 0) {
        checkActiveDownloads();
      }
    }, 4000);

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        checkActiveDownloads();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      isMounted = false;
      clearInterval(interval);
      if (progressThrottleTimer) clearTimeout(progressThrottleTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      unlisteners.forEach((u) => u());
    };
  }, []);

  // Listen to global open downloads requests (e.g. from MediaCard download badges)
  useEffect(() => {
    const handleOpenDownloads = () => {
      setActiveTab("downloads");
    };
    window.addEventListener(OPEN_DOWNLOADS_EVENT, handleOpenDownloads);
    return () => window.removeEventListener(OPEN_DOWNLOADS_EVENT, handleOpenDownloads);
  }, []);

  // Global shortcut Ctrl+K / Cmd+K to open search anywhere, even when TopBar is hidden
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Load Catalog based on current tab (with automatic Smart Mirror Failover if active mirror is down)
  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      if (activeTab === "home") {
        let [homeList, watchingList] = await Promise.all([
          api.getHomeCatalog().catch(() => [] as MediaCardType[]),
          api.getHomeCatalog("watching").catch(() => [] as MediaCardType[]),
        ]);
        if (homeList.length === 0) {
          // Active mirror failed or returned empty: auto-failover via Smart Rotator + DoH
          const rot = await api.smartSelectMirror(false).catch(() => null);
          if (rot?.selected_mirror) {
            setSettings((prev) =>
              prev ? { ...prev, active_mirror: rot.selected_mirror } : null
            );
            const bestStatus = rot.statuses.find((s) => s.mirror_url === rot.selected_mirror);
            if (bestStatus) setMirrorStatus(bestStatus);
          }
          const retryResults = await Promise.all([
            api.getHomeCatalog().catch(() => [] as MediaCardType[]),
            api.getHomeCatalog("watching").catch(() => [] as MediaCardType[]),
          ]);
          homeList = retryResults[0];
          watchingList = retryResults[1];
        }
        setHomeItems(homeList);
        setWatchingHeroItems(watchingList);
      } else if (activeTab !== "bookmarks" && activeTab !== "downloads") {
        const catList = await api.getCategoryCatalog(
          activeTab,
          activeGenre || undefined,
          activeSort !== "last" ? activeSort : undefined,
          categoryPage
        );
        setCategoryItems(catList);
      }
    } catch (err) {
      console.error("Failed to load catalog:", err);
      try {
        const downloads = await api.getDownloads();
        if (downloads && downloads.length > 0 && !navigator.onLine) {
          setActiveTab("downloads");
          return;
        }
      } catch {}
      setCatalogError(
        "Не вдалося з'єднатися з дзеркалом HDRezka. Будь ласка, перевірте з'єднання з мережею або перейдіть до розділу «Завантаження»."
      );
    } finally {
      setLoadingCatalog(false);
    }
  }, [activeTab, activeGenre, activeSort, categoryPage]);

  const loadCatalogRef = useRef(loadCatalog);
  loadCatalogRef.current = loadCatalog;

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Captcha Bridge: react to `captcha-required` / `captcha-solved` / `mirror-status-updated`
  const handleCaptchaSolved = useCallback(() => {
    // The previous catalog request was most likely blocked by the challenge: retry it.
    if (catalogError) loadCatalogRef.current();
  }, [catalogError]);

  const {
    captchaMirror,
    captchaOpening,
    toast: captchaToast,
    dismissCaptcha,
    openCaptcha,
  } = useCaptchaBridge({
    activeMirror: settings?.active_mirror,
    onMirrorStatus: (status) => setMirrorStatus(status),
    onCaptchaSolved: handleCaptchaSolved,
  });

  // Reset native document scroll when switching tabs or catalog pages
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [activeTab, categoryPage]);

  // Load initial settings and mirror status once on mount (Happy Eyeballs Startup & Auto-Pilot)
  const initializeApp = useCallback(async () => {
    try {
      const s = await api.getSettings();
      setSettings(s);

      const handleStatusCheck = async (status?: MirrorStatus) => {
        if (status) {
          setMirrorStatus(status);
        }

        let autopilot = true;
        try {
          autopilot = localStorage.getItem("rdx_mirror_autopilot") !== "false";
        } catch {
          autopilot = true;
        }

        const needsFailover =
          !status ||
          !status.online ||
          status.catalog_available === false ||
          status.stream_available === false ||
          status.latency_ms > 1800;

        if (autopilot && needsFailover) {
          try {
            const rot = await api.smartSelectMirror(false);
            if (rot?.selected_mirror) {
              setSettings((prev) =>
                prev ? { ...prev, active_mirror: rot.selected_mirror } : null
              );
              const bestStatus = rot.statuses?.find(
                (st) => st.mirror_url === rot.selected_mirror
              );
              if (bestStatus) {
                setMirrorStatus(bestStatus);
              }
              if (rot.switched) {
                loadCatalogRef.current();
              }
            }
          } catch (e) {
            console.warn("Auto-pilot smartSelectMirror failed:", e);
          }
        }
      };

      api.checkMirrorStatus(s.active_mirror)
        .then((st) => handleStatusCheck(st))
        .catch((err) => {
          console.warn("Failed checking active mirror status:", err);
          handleStatusCheck(undefined);
        });
    } catch (e) {
      console.warn("Failed to get initial settings:", e);
    }
  }, []);

  useEffect(() => {
    initializeApp();
    const timer = setTimeout(() => setMinSplashDone(true), 1750);
    return () => clearTimeout(timer);
  }, [initializeApp]);

  // Smoothly dismiss and remove persistent DOM #rdx-splash once animation finishes
  useEffect(() => {
    if (minSplashDone) {
      const splash = document.getElementById("rdx-splash");
      if (splash) {
        splash.classList.add("rdx-splash-hide");
        const cleanup = setTimeout(() => {
          splash.remove();
        }, 550);
        return () => clearTimeout(cleanup);
      }
    }
  }, [minSplashDone]);

  // OTA GitHub Release Updater
  const handleCheckUpdates = useCallback(async (manual = false): Promise<boolean> => {
    try {
      const currentVersion = await resolveAppVersion();
      const update = await checkForUpdates(currentVersion, manual);
      if (update) {
        setAvailableUpdate(update);
        setIsUpdateModalOpen(true);
        return true;
      }
      return false;
    } catch (err) {
      console.warn("OTA update check error:", err);
      return false;
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      handleCheckUpdates(false);
    }, 4500);
    return () => clearTimeout(timer);
  }, [handleCheckUpdates]);

  // Check pending ("В очікуванні") bookmarks for newly released streams on startup
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const released = await api.checkPendingBookmarkReleases();
        if (released.length > 0) {
          setReleaseNotifications(released);
        }
      } catch (err) {
        console.warn("Pending bookmark release check error:", err);
      }
    }, 3500);
    return () => clearTimeout(timer);
  }, []);

  // Check tracked series in Continue Watching / Bookmarks for new episodes on startup
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const [cw, bookmarks] = await Promise.all([
          api.getContinueWatching(20),
          api.getBookmarks(),
        ]);
        const alerts = await checkTrackedSeriesForNewEpisodes(cw, bookmarks);
        if (alerts.length > 0) {
          setNewEpisodeNotifications(alerts);
          sendNewEpisodeOsNotification(alerts);
        }
      } catch (err) {
        console.warn("New episode tracker check error:", err);
      }
    }, 5500);
    return () => clearTimeout(timer);
  }, []);

  // Load "Continue Watching" row
  const refreshContinueWatching = useCallback(async () => {
    try {
      const items = await api.getContinueWatching(20);
      setContinueWatching(items);
    } catch (err) {
      console.warn("Failed to load continue watching items:", err);
    }
  }, []);

  useEffect(() => {
    refreshContinueWatching();
    setDesktopSyncMergedListener(() => {
      refreshContinueWatching();
    });
    desktopSync.engine.syncNow().catch(() => {});
    return () => {
      setDesktopSyncMergedListener(null);
    };
  }, [refreshContinueWatching]);

  // Handle Tab Switch (resets page and category filters)
  const handleTabChange = useCallback((tab: NavTab) => {
    if (tab === activeTab && categoryPage === 1 && activeGenre === null && activeSort === "last") {
      return;
    }
    setActiveTab(tab);
    setCategoryPage(1);
    setActiveGenre(null);
    setActiveSort("last");
    setCategoryItems([]);
  }, [activeTab, categoryPage, activeGenre, activeSort]);

  // Filter & Sort Change Handlers
  const handleSortChange = useCallback((sort: string) => {
    if (sort === activeSort && categoryPage === 1) return;
    setActiveSort(sort);
    setCategoryPage(1);
    setCategoryItems([]);
  }, [activeSort, categoryPage]);

  const handleGenreChange = useCallback((genre: string | null) => {
    if (genre === activeGenre && categoryPage === 1) return;
    setActiveGenre(genre);
    setCategoryPage(1);
    setCategoryItems([]);
  }, [activeGenre, categoryPage]);

  // Open Details Modal
  const handleOpenDetails = useCallback(async (card: MediaCardType) => {
    acknowledgeNewEpisode(card.id);
    setNewEpisodeNotifications((prev) => prev.filter((item) => item.mediaId !== card.id));
    setSelectedMediaForDetails(card);
    setIsDetailsOpen(true);
    try {
      const category = await api.isBookmarked(card.id);
      setIsCurrentBookmarked(Boolean(category));
    } catch {
      setIsCurrentBookmarked(false);
    }
  }, []);

  // Toggle Bookmark
  const handleToggleBookmark = useCallback(async (bookmark: Bookmark) => {
    try {
      const added = await api.toggleBookmark(bookmark);
      setIsCurrentBookmarked(added);
      setBookmarksRefreshKey((k) => k + 1);
    } catch (err) {
      console.error("Failed to toggle bookmark:", err);
    }
  }, []);

  // Start Playback
  const handleStartPlayback = useCallback((
    details: MediaDetails,
    translatorId?: string,
    season?: number,
    episode?: number,
    positionSec?: number
  ) => {
    acknowledgeNewEpisode(details.id);
    setNewEpisodeNotifications((prev) => prev.filter((item) => item.mediaId !== details.id));
    setActivePlayerDetails(details);
    setActiveTranslatorId(translatorId);
    setActiveSeason(season);
    setActiveEpisode(episode);
    setInitialPositionSec(positionSec || 0);
    setPlayerMode("full");
  }, []);

  // Play downloaded local file in VideoPlayer
  const handlePlayDownload = useCallback(async (item: DownloadItem) => {
    try {
      const allDownloads = await api.getDownloads();
      const mediaDownloads = allDownloads.filter(
        (d) => d.media_id === item.media_id && d.status === "completed"
      );

      // Unique translators from downloaded files
      const translatorsMap = new Map<string, Translator>();
      for (const d of mediaDownloads) {
        const tId = d.translator_id || "default";
        if (!translatorsMap.has(tId)) {
          translatorsMap.set(tId, {
            id: tId,
            name: d.translator_name || "Оригінал / За замовчуванням",
            language: "ukr",
            is_active: false,
          });
        }
      }
      const translators = Array.from(translatorsMap.values());

      // If series, populate seasons and episodes from local files
      const isSeries = item.media_type === "series" || item.season != null;
      const seasonsMap = new Set<number>();
      const episodesList: any[] = [];

      if (isSeries) {
        for (const d of mediaDownloads) {
          const sNum = d.season || 1;
          const eNum = d.episode || 1;
          seasonsMap.add(sNum);
          episodesList.push({
            id: `${sNum}_${eNum}`,
            season_id: String(sNum),
            episode_id: String(eNum),
            title: `Серія ${eNum}`,
            sub_title: d.translator_name || "",
          });
        }
      }

      const seasons = Array.from(seasonsMap)
        .sort((a, b) => a - b)
        .map((sNum) => ({
          id: String(sNum),
          title: `${sNum} сезон`,
        }));

      const assetUrl = convertFileSrc(item.file_path);
      const streamData: StreamData = {
        qualities: [
          {
            label: item.quality || "1080p",
            hls_url: null,
            mp4_url: assetUrl,
          },
        ],
        subtitles: [],
        default_quality: item.quality || "1080p",
        thumbnails: null,
      };

      const offlineDetails: MediaDetails = {
        id: item.media_id,
        url: "",
        title: item.title,
        orig_title: item.orig_title || null,
        poster: item.poster_url,
        high_res_poster: null,
        imdb_rating: null,
        kp_rating: null,
        description: `Офлайн-файл: ${item.file_path}`,
        info_table: [
          ["Формат", "MP4 (Офлайн)"],
          ["Якість", item.quality],
          ["Розмір", `${(item.total_bytes / (1024 * 1024)).toFixed(1)} MB`],
          ["Озвучення", item.translator_name || "За замовчуванням"],
        ],
        translators,
        seasons,
        episodes: episodesList,
        initial_streams: streamData,
        is_offline: true,
      };

      setActivePlayerDetails(offlineDetails);
      setActiveTranslatorId(item.translator_id || translators[0]?.id);
      setActiveSeason(item.season || 1);
      setActiveEpisode(item.episode || 1);
      setInitialPositionSec(0);
      setPlayerMode("full");
    } catch (err) {
      console.error("Failed to play offline download:", err);
    }
  }, []);

  // Handle in-player translator change for series
  const handlePlayerTranslatorChange = async (
    tId: string
  ): Promise<{ ok: boolean; shortBadge?: string; detailText?: string }> => {
    if (
      !activePlayerDetails ||
      activePlayerDetails.is_offline ||
      !(activePlayerDetails.seasons && activePlayerDetails.seasons.length > 0)
    ) {
      setActiveTranslatorId(tId);
      return { ok: true };
    }

    try {
      const epData = await api.getEpisodes(
        activePlayerDetails.id,
        tId,
        activePlayerDetails.url
      );

      const targetSeason = activeSeason || 1;
      const targetEpisode = activeEpisode || 1;
      const hasEpisode =
        epData.episodes.length > 0
          ? epData.episodes.some(
              (ep) =>
                parseInt(ep.season_id, 10) === targetSeason &&
                parseInt(ep.episode_id, 10) === targetEpisode
            )
          : epData.seasons.some((s) => parseInt(s.id, 10) === targetSeason);

      if (!hasEpisode) {
        let shortBadge = "Немає";
        let detailText = "немає цієї серії";

        const seasonExists = epData.seasons.some(
          (s) => parseInt(s.id, 10) === targetSeason
        );
        if (seasonExists) {
          const maxEp = epData.episodes
            .filter((ep) => parseInt(ep.season_id, 10) === targetSeason)
            .reduce((max, ep) => {
              const n = parseInt(ep.episode_id, 10);
              return !isNaN(n) && n > max ? n : max;
            }, 0);
          if (maxEp > 0) {
            shortBadge = `до E${maxEp}`;
            detailText = `Сезон ${targetSeason} лише до ${maxEp} серії`;
          }
        } else {
          const nums = Array.from(
            new Set(
              epData.seasons
                .map((s) => parseInt(s.id, 10))
                .filter((n) => !isNaN(n))
            )
          ).sort((a, b) => a - b);

          if (nums.length === 1) {
            shortBadge = `лише S${nums[0]}`;
            detailText = `доступна лише в Сезоні ${nums[0]}`;
          } else if (nums.length > 1) {
            const isContiguous = nums.every(
              (n, idx) => idx === 0 || n === nums[idx - 1] + 1
            );
            if (isContiguous) {
              shortBadge = `S${nums[0]}–S${nums[nums.length - 1]}`;
              detailText = `доступна: Сезони ${nums[0]}–${nums[nums.length - 1]}`;
            } else {
              shortBadge = `S${nums.join(",")}`;
              detailText = `доступна: Сезони ${nums.join(", ")}`;
            }
          }
        }

        return { ok: false, shortBadge, detailText };
      }

      const updatedDetails: MediaDetails = {
        ...activePlayerDetails,
        seasons: epData.seasons,
        episodes: epData.episodes,
        initial_streams: epData.stream_data || activePlayerDetails.initial_streams,
      };
      setActivePlayerDetails(updatedDetails);
      setActiveTranslatorId(tId);
      return { ok: true };
    } catch (err) {
      console.warn("Failed to update episodes on translator change:", err);
      return {
        ok: false,
        shortBadge: "Помилка",
        detailText: "не вдалося перевірити озвучку",
      };
    }
  };

  // 1-Click direct play from MediaCard
  const handleDirectPlay = useCallback(async (card: MediaCardType) => {
    try {
      let details = await api.getMediaDetails(card.url);
      let saved = details.id
        ? await api.getWatchProgress(details.id).catch(() => null)
        : null;
      if (!saved && card.id && card.id !== details.id) {
        saved = await api.getWatchProgress(card.id).catch(() => null);
      }

      const isSeries = Boolean(
        (details.seasons && details.seasons.length > 0) || saved?.season
      );
      const hidePrem = Boolean(settings?.hide_premium);
      const nonPremium = hidePrem
        ? details.translators.filter((t) => !t.is_premium)
        : details.translators;
      const pool = nonPremium.length > 0 ? nonPremium : details.translators;
      const savedTranslatorObj = saved?.translator_id
        ? details.translators.find((t) => t.id === saved.translator_id)
        : undefined;
      const useSaved =
        saved?.translator_id &&
        (!hidePrem || nonPremium.length === 0 || !savedTranslatorObj?.is_premium);
      const translatorId =
        (useSaved ? saved?.translator_id : undefined) ||
        pool.find((t) => t.is_active)?.id ||
        pool[0]?.id;

      if (isSeries && translatorId) {
        try {
          const epData = await api.getEpisodes(details.id, translatorId, details.url);
          if (epData.episodes && epData.episodes.length > 0) {
            details = {
              ...details,
              seasons: epData.seasons.length > 0 ? epData.seasons : details.seasons,
              episodes: epData.episodes,
              initial_streams: epData.stream_data || details.initial_streams,
            };
          }
        } catch (epErr) {
          console.warn("Failed to fetch episodes for direct play translator:", epErr);
        }
      }

      const season = isSeries ? saved?.season || 1 : undefined;
      const episode = isSeries ? saved?.episode || 1 : undefined;
      const pos = saved?.position_sec || 0;

      handleStartPlayback(details, translatorId, season, episode, pos);
    } catch (e) {
      console.error("Direct play error:", e);
      handleOpenDetails(card);
    }
  }, [handleStartPlayback, handleOpenDetails, settings?.hide_premium]);

  // Resume from Continue Watching Card
  const handleResumeContinueWatching = useCallback(async (item: WatchProgress) => {
    try {
      let details = await api.getMediaDetails(item.media_url);

      const isSeries = Boolean(
        (details.seasons && details.seasons.length > 0) || item.season
      );
      const hidePrem = Boolean(settings?.hide_premium);
      const nonPremium = hidePrem
        ? details.translators.filter((t) => !t.is_premium)
        : details.translators;
      const pool = nonPremium.length > 0 ? nonPremium : details.translators;
      const itemTranslatorObj = item.translator_id
        ? details.translators.find((t) => t.id === item.translator_id)
        : undefined;
      const useItemTranslator =
        item.translator_id &&
        (!hidePrem || nonPremium.length === 0 || !itemTranslatorObj?.is_premium);
      const targetTranslator =
        (useItemTranslator ? item.translator_id : undefined) ||
        pool.find((t) => t.is_active)?.id ||
        pool[0]?.id;

      if (isSeries && targetTranslator) {
        try {
          const epData = await api.getEpisodes(details.id, targetTranslator, details.url);
          if (epData.episodes && epData.episodes.length > 0) {
            details = {
              ...details,
              seasons: epData.seasons.length > 0 ? epData.seasons : details.seasons,
              episodes: epData.episodes,
              initial_streams: epData.stream_data || details.initial_streams,
            };
          }
        } catch (epErr) {
          console.warn("Failed to fetch episodes for resumed translator:", epErr);
        }
      }

      handleStartPlayback(
        details,
        targetTranslator,
        item.season || undefined,
        item.episode || undefined,
        item.position_sec
      );
    } catch (e) {
      console.error("Resume error:", e);
    }
  }, [handleStartPlayback, settings?.hide_premium]);

  // Remove from Continue Watching
  const handleRemoveContinueWatching = useCallback(async (mediaId: string) => {
    try {
      await api.deleteWatchProgress(mediaId);
      setContinueWatching((prev) => prev.filter((p) => p.media_id !== mediaId));
    } catch (e) {
      console.error("Failed to delete watch progress:", e);
    }
  }, []);

  // Memoized Hero Banner items from "Зараз дивляться" (Top-10 trending hits)
  const featuredHeroItems = useMemo(() => {
    const source = watchingHeroItems.length > 0 ? watchingHeroItems : homeItems;
    if (source.length === 0) return [];

    const valid = source.filter(
      (item) => item.title && item.poster && !item.poster.includes("placeholder")
    );

    const selected: MediaCardType[] = [];
    const seen = new Set<string>();

    for (const item of valid) {
      const key = item.id || item.url;
      if (!seen.has(key)) {
        seen.add(key);
        selected.push(item);
      }
      if (selected.length >= 10) break;
    }

    return selected.length > 0 ? selected : valid.slice(0, 10);
  }, [watchingHeroItems, homeItems]);

  const trendingHomeItems = useMemo(() => homeItems.slice(0, 18), [homeItems]);
  const filmsHomeItems = useMemo(
    () =>
      homeItems
        .filter(
          (i) =>
            !i.series_info &&
            !i.entity_type?.toLowerCase().includes("series") &&
            !i.entity_type?.toLowerCase().includes("аніме")
        )
        .slice(0, 18),
    [homeItems]
  );
  const seriesHomeItems = useMemo(
    () =>
      homeItems
        .filter(
          (i) =>
            i.series_info ||
            i.entity_type?.toLowerCase().includes("series") ||
            i.entity_type?.toLowerCase().includes("серіал")
        )
        .slice(0, 18),
    [homeItems]
  );
  const cartoonsHomeItems = useMemo(
    () =>
      homeItems
        .filter(
          (i) =>
            i.entity_type?.toLowerCase().includes("cartoon") ||
            i.entity_type?.toLowerCase().includes("anime") ||
            i.entity_type?.toLowerCase().includes("мульт") ||
            i.entity_type?.toLowerCase().includes("аніме")
        )
        .slice(0, 18),
    [homeItems]
  );
  const handleMoreFilms = useCallback(() => handleTabChange("films"), [handleTabChange]);
  const handleMoreSeries = useCallback(() => handleTabChange("series"), [handleTabChange]);
  const handleMoreCartoons = useCallback(() => handleTabChange("cartoons"), [handleTabChange]);

  const isBackgroundHidden =
    isDetailsOpen ||
    Boolean(activePlayerDetails && (playerMode === "full" || playerMode === "os_pip"));

  // Close Video Player
  const handleClosePlayer = useCallback(() => {
    setActivePlayerDetails(null);
    refreshContinueWatching();
  }, [refreshContinueWatching]);

  return (
    <div
      className={`${
        isBackgroundHidden ? "h-screen overflow-hidden" : "min-h-screen overflow-x-clip"
      } bg-[var(--bg-base,#000000)] text-white flex ${
        isTv2Layout ? "flex-row" : "flex-col"
      } font-sans selection:bg-rose-500/30 selection:text-white`}
    >
      {/* Optional TV2 Side Rail Navigation */}
      {isTv2Layout && !isBackgroundHidden && (
        <DesktopSideNavRail
          activeTab={activeTab}
          onTabChange={handleTabChange}
          onOpenSearch={() => setIsSearchOpen(true)}
          onOpenRandomizer={() => setIsRandomizerOpen(true)}
          onOpenMirrorModal={() => setIsMirrorModalOpen(true)}
          onOpenSettings={() => setIsMirrorModalOpen(true)}
          activeDownloadsCount={activeDownloadsCount}
        />
      )}

      <div className={isTv2Layout ? "flex-1 min-w-0 flex flex-col relative" : "flex-1 flex flex-col"}>
      {/* Top Android TV Navigation Bar (Desktop) or Category Strip (TV2) */}
      {!isBackgroundHidden && (
        isTv2Layout ? (
          <DesktopTv2CategoryStrip
            activeTab={activeTab}
            onTabChange={handleTabChange}
            overlay={activeTab === "home" && !catalogError && trendingHomeItems.length > 0}
          />
        ) : (
          <TopBar
            activeTab={activeTab}
            onTabChange={handleTabChange}
            onOpenSearch={() => setIsSearchOpen(true)}
            onOpenRandomizer={() => setIsRandomizerOpen(true)}
            onOpenMirrorModal={() => setIsMirrorModalOpen(true)}
            onOpenSettings={() => setIsMirrorModalOpen(true)}
            mirrorStatus={mirrorStatus}
            activeMirrorUrl={settings?.active_mirror || "https://rezka-tv.org"}
            activeDownloadsCount={activeDownloadsCount}
          />
        )
      )}

      {/* Cloudflare / Captcha Bridge Banner (event-driven, hidden behind full-screen overlays) */}
      {!isBackgroundHidden && (
        <CaptchaBanner
          mirror={captchaMirror}
          opening={captchaOpening}
          onOpen={openCaptcha}
          onDismiss={dismissCaptcha}
        />
      )}

      {/* Main Content Area (hidden when full-screen Details or full-screen VideoPlayer is open so WebKit skips compositing 90 background cards) */}
      <main className={isBackgroundHidden ? "hidden" : "flex-1 flex flex-col pb-24"}>
        {activeTab === "bookmarks" ? (
          <Suspense fallback={null}>
            <BookmarksView
              onSelectMedia={handleOpenDetails}
              onPlayDirect={handleDirectPlay}
              refreshKey={`${bookmarksRefreshKey}-${isDetailsOpen}`}
            />
          </Suspense>
        ) : activeTab === "downloads" ? (
          <Suspense fallback={null}>
            <DownloadsView onPlayDownload={handlePlayDownload} />
          </Suspense>
        ) : catalogError ? (
          <div className="flex-1 flex flex-col items-center justify-center py-32 px-6 text-center space-y-4">
            <div className="w-16 h-16 rounded-3xl bg-rose-950/40 border border-rose-500/30 flex items-center justify-center text-rose-500">
              <AlertCircle className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold text-white">Помилка завантаження</h3>
            <p className="text-xs text-zinc-400 max-w-md">{catalogError}</p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                onClick={loadCatalog}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs transition-colors cursor-pointer shadow-lg shadow-rose-950/50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Спробувати знову</span>
              </button>
              <button
                onClick={() => setActiveTab("downloads")}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-semibold text-xs border border-white/10 transition-colors cursor-pointer shadow-lg"
              >
                <span>Офлайн-завантаження</span>
              </button>
              <button
                onClick={() => setIsMirrorModalOpen(true)}
                className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs border border-white/10 transition-colors cursor-pointer"
              >
                Налаштування дзеркал
              </button>
            </div>
          </div>
        ) : activeTab === "home" ? (
          loadingCatalog && trendingHomeItems.length === 0 ? (
            <>
              {/* Hero Banner Skeleton */}
              <div
                data-testid="hero-skeleton"
                className="w-full h-[46vh] min-h-[340px] max-h-[500px] bg-zinc-950 relative overflow-hidden flex items-end pb-9 px-[var(--page-px)]"
              >
                <div className="absolute inset-0 bg-gradient-to-tr from-zinc-950 via-zinc-900/40 to-zinc-950" />
                <div className="absolute inset-0 bg-gradient-to-t from-[var(--bg-base,#000000)] via-transparent to-transparent" />
                <div className="relative z-10 w-full max-w-2xl space-y-4">
                  <div className="flex items-center gap-2.5">
                    <div className="h-6 w-20 rounded-lg bg-zinc-800/80 animate-pulse" />
                    <div className="h-6 w-28 rounded-lg bg-zinc-800/60 animate-pulse" />
                    <div className="h-6 w-16 rounded-lg bg-zinc-800/60 animate-pulse" />
                  </div>
                  <div className="space-y-2">
                    <div className="h-10 w-3/4 rounded-xl bg-zinc-800/90 animate-pulse" />
                    <div className="h-6 w-1/2 rounded-lg bg-zinc-800/60 animate-pulse" />
                  </div>
                  <div className="space-y-1.5 pt-1">
                    <div className="h-3.5 w-full max-w-lg rounded-md bg-zinc-800/50 animate-pulse" />
                    <div className="h-3.5 w-4/5 max-w-md rounded-md bg-zinc-800/50 animate-pulse" />
                  </div>
                  <div className="flex items-center gap-3 pt-3">
                    <div className="h-12 w-44 rounded-2xl bg-rose-600/30 border border-rose-500/20 animate-pulse" />
                    <div className="h-12 w-36 rounded-2xl bg-zinc-800/80 border border-white/5 animate-pulse" />
                  </div>
                </div>
              </div>

              {/* 3 Skeleton Swimlane Rows */}
              <div className="space-y-4">
                <Swimlane
                  title="Завантаження..."
                  items={[]}
                  loading={true}
                  onSelectCard={() => {}}
                />
                <Swimlane
                  title="Завантаження..."
                  items={[]}
                  loading={true}
                  onSelectCard={() => {}}
                />
                <Swimlane
                  title="Завантаження..."
                  items={[]}
                  loading={true}
                  onSelectCard={() => {}}
                />
              </div>
            </>
          ) : (
            <>
              {/* Ambient Hero Banner Carousel */}
              <HeroBanner
                items={featuredHeroItems}
                onPlay={handleDirectPlay}
                onOpenDetails={handleOpenDetails}
                paused={Boolean(activePlayerDetails)}
              />

              {/* Special "Продовжити перегляд" Swimlane */}
              {continueWatching.length > 0 && (
                <ContinueWatchingSwimlane
                  items={continueWatching}
                  onResume={handleResumeContinueWatching}
                  onRemove={handleRemoveContinueWatching}
                  onOpenDetails={handleOpenDetails}
                />
              )}

              {/* Swimlanes for Home Rows */}
              <div className="space-y-4">
                <Swimlane
                  title="Популярне та оновлення"
                  badge="Сьогодні"
                  items={trendingHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                />

                {/* Categorized Swimlanes */}
                <Swimlane
                  title="Фільми"
                  subtitle="Кращі кінопрем'єри"
                  items={filmsHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                  onMoreClick={handleMoreFilms}
                />

                <Swimlane
                  title="Серіали"
                  subtitle="Популярні багатосерійні шоу"
                  items={seriesHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                  onMoreClick={handleMoreSeries}
                />

                <Swimlane
                  title="Мультфільми та Аніме"
                  items={cartoonsHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                  onMoreClick={handleMoreCartoons}
                />
              </div>
            </>
          )
        ) : (
          /* Category Grid View (Films / Series / Cartoons / Anime / New) */
          <div className="w-full px-[var(--page-px)] py-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight capitalize">
                {activeTab === "films"
                  ? "Фільми"
                  : activeTab === "series"
                  ? "Серіали"
                  : activeTab === "cartoons"
                  ? "Мультфільми"
                  : activeTab === "animation"
                  ? "Аніме"
                  : activeGenre === "films"
                  ? "Новинки: Фільми"
                  : activeGenre === "series"
                  ? "Новинки: Серіали"
                  : activeGenre === "cartoons"
                  ? "Новинки: Мультфільми"
                  : activeGenre === "animation"
                  ? "Новинки: Аніме"
                  : "Новинки кіно"}
              </h1>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  disabled={categoryPage <= 1}
                  onClick={() => {
                    playButtonClickSound();
                    setCategoryItems([]);
                    setCategoryPage((p) => Math.max(1, p - 1));
                  }}
                  className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-xs font-semibold text-zinc-300 disabled:opacity-40 hover:text-white transition-colors cursor-pointer"
                >
                  Попередня
                </button>
                <span className="text-xs font-mono text-zinc-400">
                  Сторінка {categoryPage}
                </span>
                <button
                  onClick={() => {
                    playButtonClickSound();
                    setCategoryItems([]);
                    setCategoryPage((p) => p + 1);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-white/10 text-xs font-semibold text-zinc-300 hover:text-white transition-colors cursor-pointer"
                >
                  Наступна
                </button>
              </div>
            </div>

            {/* HDRezka Category Filters & Genres Bar */}
            <CategoryFilterBar
              category={activeTab}
              activeSort={activeSort}
              onSortChange={handleSortChange}
              activeGenre={activeGenre}
              onGenreChange={handleGenreChange}
            />

            {loadingCatalog && categoryItems.length === 0 ? (
              <div
                data-testid="category-skeleton-grid"
                className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5"
              >
                {Array.from({ length: 12 }).map((_, idx) => (
                  <div key={idx} className="space-y-2.5">
                    <div className="aspect-[2/3] rounded-2xl bg-zinc-900/80 border border-white/5 animate-pulse bg-gradient-to-tr from-zinc-900 via-zinc-800/60 to-zinc-900" />
                    <div className="h-3.5 w-3/4 rounded-md bg-zinc-800/80 animate-pulse" />
                    <div className="h-2.5 w-1/2 rounded-md bg-zinc-900/80 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : categoryItems.length === 0 ? (
              <div className="py-24 text-center space-y-2">
                <p className="text-zinc-300 font-semibold text-base">Нічого не знайдено</p>
                <p className="text-zinc-500 text-xs max-w-sm mx-auto">
                  За обраним фільтром або жанром немає елементів. Спробуйте змінити сортування або скинути жанр.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(185px,1fr))] lg:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5">
                {categoryItems.map((card) => (
                  <MediaCard
                    key={card.id || card.url}
                    card={card}
                    onSelect={handleOpenDetails}
                    onPlayDirect={handleDirectPlay}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </main>
      </div>

      {/* Media Details Modal */}
      <Suspense fallback={null}>
        {isDetailsOpen && selectedMediaForDetails && (
          <MediaDetailsModal
            media={selectedMediaForDetails}
            isOpen={isDetailsOpen}
            onClose={() => setIsDetailsOpen(false)}
            onPlay={handleStartPlayback}
            onSelectMedia={handleOpenDetails}
            isBookmarked={isCurrentBookmarked}
            onToggleBookmark={handleToggleBookmark}
            hidePremium={Boolean(settings?.hide_premium)}
          />
        )}

        {/* Spotlight Search Modal */}
        {isSearchOpen && (
          <SearchModal
            isOpen={isSearchOpen}
            onClose={() => setIsSearchOpen(false)}
            onSelectMedia={handleOpenDetails}
          />
        )}

        {/* Mirror Manager & Network Settings Modal */}
        {isMirrorModalOpen && (
          <MirrorModal
            isOpen={isMirrorModalOpen}
            onClose={() => setIsMirrorModalOpen(false)}
            onMirrorChanged={(newMirror) => {
              setSettings((prev) => (prev ? { ...prev, active_mirror: newMirror } : null));
              loadCatalog();
            }}
            onSettingsChanged={(updated) => setSettings(updated)}
            onCheckUpdates={() => handleCheckUpdates(true)}
          />
        )}

        {/* OTA GitHub Release Auto-Updater Modal */}
        {isUpdateModalOpen && availableUpdate && (
          <UpdateModal
            update={availableUpdate}
            isOpen={isUpdateModalOpen}
            onClose={() => setIsUpdateModalOpen(false)}
          />
        )}
        {isRandomizerOpen && (
          <RandomPickerModal
            isOpen={isRandomizerOpen}
            onClose={() => setIsRandomizerOpen(false)}
            onSelectMedia={handleOpenDetails}
          />
        )}
      </Suspense>

      {/* Release & New Episode Notifications Toast Stack */}
      {(releaseNotifications.length > 0 || newEpisodeNotifications.length > 0) && (
        <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 max-w-sm w-full pointer-events-none">
          {newEpisodeNotifications.map((ep) => (
            <div
              key={`ep-${ep.mediaId}`}
              className="pointer-events-auto flex items-center gap-3.5 p-3.5 rounded-2xl bg-zinc-900/95 border border-emerald-500/40 shadow-2xl shadow-black/70 backdrop-blur-xl animate-in fade-in slide-in-from-bottom-4 duration-300"
            >
              {ep.posterUrl && (
                <img
                  src={ep.posterUrl}
                  alt={ep.title}
                  className="w-11 h-16 object-cover rounded-lg border border-white/10 shrink-0"
                />
              )}
              <div
                className="flex-1 min-w-0 cursor-pointer"
                onClick={() => {
                  handleOpenDetails({
                    id: ep.mediaId,
                    url: ep.mediaUrl,
                    title: ep.title,
                    poster: ep.posterUrl,
                    entity_type: ep.mediaType,
                    series_info: null,
                    misc_info: "",
                    rating: null,
                  });
                }}
              >
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Нова серія · {ep.latestLabel}
                </p>
                <p className="text-sm font-bold text-white truncate">{ep.title}</p>
                <p className="text-xs text-zinc-400">
                  Натисніть, щоб відкрити та подивитись
                </p>
              </div>
              <button
                onClick={() => {
                  acknowledgeNewEpisode(ep.mediaId);
                  setNewEpisodeNotifications((prev) =>
                    prev.filter((item) => item.mediaId !== ep.mediaId)
                  );
                }}
                title="Закрити"
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>
          ))}
          {releaseNotifications.map((bm) => (
            <div
              key={bm.media_id}
              className="pointer-events-auto flex items-center gap-3.5 p-3.5 rounded-2xl bg-zinc-900/95 border border-emerald-500/40 shadow-2xl shadow-black/70 backdrop-blur-xl animate-in fade-in slide-in-from-bottom-4 duration-300"
            >
              {bm.poster_url && (
                <img
                  src={bm.poster_url}
                  alt={bm.title}
                  className="w-11 h-16 object-cover rounded-lg border border-white/10 shrink-0"
                />
              )}
              <div
                className="flex-1 min-w-0 cursor-pointer"
                onClick={() => {
                  handleOpenDetails({
                    id: bm.media_id,
                    url: bm.media_url,
                    title: bm.title,
                    poster: bm.poster_url,
                    entity_type: bm.media_type,
                    series_info: null,
                    misc_info: bm.year_info || "",
                    rating: bm.rating,
                  });
                  setReleaseNotifications((prev) =>
                    prev.filter((item) => item.media_id !== bm.media_id)
                  );
                }}
              >
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Вийшло на сайті!
                </p>
                <p className="text-sm font-bold text-white truncate">{bm.title}</p>
                <p className="text-xs text-zinc-400">
                  З&apos;явився плеєр — натисніть, щоб відкрити
                </p>
              </div>
              <button
                onClick={() =>
                  setReleaseNotifications((prev) =>
                    prev.filter((item) => item.media_id !== bm.media_id)
                  )
                }
                title="Закрити"
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Custom Cinema Video Player (Overlay / Docked Mini-Player / OS PiP) */}
      {activePlayerDetails && (
        <Suspense fallback={null}>
          <VideoPlayer
            details={activePlayerDetails}
            initialStreams={activePlayerDetails.initial_streams}
            activeTranslatorId={activeTranslatorId}
            activeSeason={activeSeason}
            activeEpisode={activeEpisode}
            initialPositionSec={initialPositionSec}
            mode={playerMode}
            onModeChange={setPlayerMode}
            onClose={handleClosePlayer}
            onEpisodeChange={(season, episode) => {
              setActiveSeason(season);
              setActiveEpisode(episode);
              setInitialPositionSec(0);
            }}
            onTranslatorChange={handlePlayerTranslatorChange}
            startFullscreen={Boolean(settings?.start_fullscreen)}
            hidePremium={Boolean(settings?.hide_premium)}
          />
        </Suspense>
      )}

      {/* Captcha solved toast (auto-dismiss, event-driven) */}
      <CaptchaToast message={isBackgroundHidden ? null : captchaToast} />
    </div>
  );
}
