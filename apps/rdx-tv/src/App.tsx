import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { RefreshCw, AlertCircle } from "lucide-react";
import type {
  AppSettings,
  Bookmark,
  MediaCard as MediaCardType,
  MediaDetails,
  MirrorStatus,
  WatchProgress,
} from "@kfdx/tv-core";
import {
  BookmarksView,
  CategoryFilterBar,
  ContinueWatchingSwimlane,
  HeroBanner,
  MediaCard,
  MediaDetailsModal,
  SearchModal,
  SideNavRail,
  Swimlane,
  TopBar,
  Tv2TopBar,
  VideoPlayer,
  getTvSyncEngine,
  platform,
  playButtonClickSound,
  setTvSyncMergedListener,
  useTvBack,
  useTvLayoutMode,
  useTvNavigation,
  type NavTab,
  type PlayerMode,
} from "@kfdx/tv-shell";
import { api } from "./services/api";
import { MirrorModal } from "./components/MirrorModal";

export default function App() {
  // Navigation & Settings State
  const layoutMode = useTvLayoutMode();
  const [activeTab, setActiveTab] = useState<NavTab>("home");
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
  const [isMirrorModalOpen, setIsMirrorModalOpen] = useState(false);
  const [selectedMediaForDetails, setSelectedMediaForDetails] = useState<MediaCardType | null>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [releaseNotifications, setReleaseNotifications] = useState<Bookmark[]>([]);
  const [exitToast, setExitToast] = useState(false);
  const lastBackPressRef = useRef<number>(0);

  // Player State
  const [activePlayerDetails, setActivePlayerDetails] = useState<MediaDetails | null>(null);

  // Back on category/bookmarks returns to Home; Double-Back on Home exits TV app cleanly
  const isRootScreen =
    !isDetailsOpen &&
    !isSearchOpen &&
    !isMirrorModalOpen &&
    !activePlayerDetails;

  const exitToastTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (exitToastTimerRef.current) window.clearTimeout(exitToastTimerRef.current);
    };
  }, []);

  useTvBack(isRootScreen, () => {
    if (activeTab !== "home") {
      setActiveTab("home");
      return;
    }
    const now = Date.now();
    if (now - lastBackPressRef.current < 2500) {
      platform.exitApp();
      window.close();
    } else {
      lastBackPressRef.current = now;
      setExitToast(true);
      if (exitToastTimerRef.current) window.clearTimeout(exitToastTimerRef.current);
      exitToastTimerRef.current = window.setTimeout(() => setExitToast(false), 2500);
    }
  });

  // Global TV D-Pad Spatial Navigation (stays active inside VideoPlayer OSD/drawers via data-tv-scope="modal")
  useTvNavigation(false);
  const [playerMode, setPlayerMode] = useState<PlayerMode>("full");
  const [activeTranslatorId, setActiveTranslatorId] = useState<string | undefined>();
  const [activeSeason, setActiveSeason] = useState<number | undefined>();
  const [activeEpisode, setActiveEpisode] = useState<number | undefined>();
  const [initialPositionSec, setInitialPositionSec] = useState<number>(0);

  // Bookmarks check state for current media
  const [isCurrentBookmarked, setIsCurrentBookmarked] = useState(false);
  const [bookmarksRefreshKey, setBookmarksRefreshKey] = useState(0);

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
        if (homeList.length === 0) {
          setCatalogError(
            "Не вдалося завантажити каталог з дзеркала HDRezka. Оберіть інше дзеркало або перевірте підключення."
          );
        }
        setHomeItems(homeList);
        setWatchingHeroItems(watchingList);
      } else if (activeTab !== "bookmarks") {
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
      setCatalogError(
        "Не вдалося з'єднатися з дзеркалом HDRezka. Будь ласка, перевірте з'єднання з мережею або оберіть інше дзеркало."
      );
    } finally {
      setLoadingCatalog(false);
    }
  }, [activeTab, activeGenre, activeSort, categoryPage]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Load initial settings and mirror status (Happy Eyeballs Startup & Auto-Pilot)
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
                loadCatalog();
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
  }, [loadCatalog]);

  useEffect(() => {
    initializeApp();
    const timer = setTimeout(() => setMinSplashDone(true), 2200);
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
    setTvSyncMergedListener(() => {
      refreshContinueWatching();
    });
    getTvSyncEngine().syncNow().catch(() => {});
    return () => {
      setTvSyncMergedListener(null);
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
    setActivePlayerDetails(details);
    setActiveTranslatorId(translatorId);
    setActiveSeason(season);
    setActiveEpisode(episode);
    setInitialPositionSec(positionSec || 0);
    setPlayerMode("full");
  }, []);

  // Handle in-player translator change for series
  const handlePlayerTranslatorChange = async (tId: string) => {
    setActiveTranslatorId(tId);
    if (!activePlayerDetails) return;

    if (activePlayerDetails.seasons && activePlayerDetails.seasons.length > 0) {
      try {
        const epData = await api.getEpisodes(
          activePlayerDetails.id,
          tId,
          activePlayerDetails.url
        );
        const updatedDetails: MediaDetails = {
          ...activePlayerDetails,
          seasons: epData.seasons,
          episodes: epData.episodes,
          initial_streams: epData.stream_data || activePlayerDetails.initial_streams,
        };
        setActivePlayerDetails(updatedDetails);

        // Check if currently activeSeason exists in new translator's seasons
        const seasonExists = epData.seasons.some(
          (s) => parseInt(s.id, 10) === activeSeason
        );
        if (!seasonExists && epData.seasons.length > 0) {
          const firstSeasonNum = parseInt(epData.seasons[0].id, 10);
          setActiveSeason(isNaN(firstSeasonNum) ? 1 : firstSeasonNum);
          setActiveEpisode(1);
          setInitialPositionSec(0);
        }
      } catch (err) {
        console.error("Failed to update episodes on translator change:", err);
      }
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
      const translatorId =
        saved?.translator_id ||
        details.translators.find((t) => t.is_active)?.id ||
        details.translators[0]?.id;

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
  }, [handleStartPlayback, handleOpenDetails]);

  // Resume from Continue Watching Card
  const handleResumeContinueWatching = useCallback(async (item: WatchProgress) => {
    try {
      let details = await api.getMediaDetails(item.media_url);

      const isSeries = Boolean(
        (details.seasons && details.seasons.length > 0) || item.season
      );
      const targetTranslator =
        item.translator_id ||
        details.translators.find((t) => t.is_active)?.id ||
        details.translators[0]?.id;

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
  }, [handleStartPlayback]);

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

  const isBackgroundHidden = isDetailsOpen || Boolean(activePlayerDetails && playerMode === "full");

  // Close Video Player
  const handleClosePlayer = useCallback(() => {
    setActivePlayerDetails(null);
    refreshContinueWatching();
  }, [refreshContinueWatching]);

  const mainContent = (
    <main className={isBackgroundHidden ? "hidden" : "flex-1 relative overflow-y-auto overflow-x-hidden flex flex-col pb-24"}>
      {layoutMode === "tv2" && !isBackgroundHidden && (
        <Tv2TopBar
          activeTab={activeTab}
          onTabChange={handleTabChange}
          overlay={activeTab === "home" && !catalogError}
        />
      )}
        {activeTab === "bookmarks" ? (
          <BookmarksView
            onSelectMedia={handleOpenDetails}
            onPlayDirect={handleDirectPlay}
            refreshKey={`${bookmarksRefreshKey}-${isDetailsOpen}`}
          />
        ) : catalogError ? (
          <div className="flex-1 flex flex-col items-center justify-center py-32 px-6 text-center space-y-4">
            <div className="w-16 h-16 rounded-3xl bg-rose-950/40 border border-rose-500/30 flex items-center justify-center text-rose-500">
              <AlertCircle className="w-8 h-8" />
            </div>
            <h3 className="text-xl font-bold text-white">Помилка завантаження</h3>
            <p className="text-xs text-zinc-400 max-w-md">{catalogError}</p>
            <div data-tv-row="catalog-error" className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                data-tv-focusable
                data-tv-autofocus
                onClick={loadCatalog}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs transition-colors cursor-pointer shadow-lg shadow-rose-950/50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Спробувати знову</span>
              </button>
              <button
                data-tv-focusable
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
                className="w-full h-[52vh] min-h-[380px] max-h-[560px] bg-zinc-950 relative overflow-hidden flex items-end pb-12 px-[var(--tv-px)]"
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

                {/* Categorized Swimlanes (Off-screen rows deferred via content-visibility: auto) */}
                <Swimlane
                  title="Фільми"
                  subtitle="Кращі кінопрем'єри"
                  items={filmsHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                  onMoreClick={handleMoreFilms}
                  className="cv-auto"
                />

                <Swimlane
                  title="Серіали"
                  subtitle="Популярні багатосерійні шоу"
                  items={seriesHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                  onMoreClick={handleMoreSeries}
                  className="cv-auto"
                />

                <Swimlane
                  title="Мультфільми та Аніме"
                  items={cartoonsHomeItems}
                  onSelectCard={handleOpenDetails}
                  onPlayDirect={handleDirectPlay}
                  onMoreClick={handleMoreCartoons}
                  className="cv-auto"
                />
              </div>
            </>
          )
        ) : (
          /* Category Grid View (Films / Series / Cartoons / Anime / New) */
          <div className="w-full px-[var(--tv-px)] py-6 space-y-6">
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
              <div className="flex items-center gap-2 self-start sm:self-auto" data-tv-row>
                <button
                  data-tv-focusable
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
                  data-tv-focusable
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
              <>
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
                {/* Bottom Pagination Bar for effortless TV D-pad browsing */}
                <div className="flex items-center justify-center gap-4 pt-6 pb-4" data-tv-row>
                  <button
                    data-tv-focusable
                    disabled={categoryPage <= 1}
                    onClick={() => {
                      playButtonClickSound();
                      setCategoryItems([]);
                      setCategoryPage((p) => Math.max(1, p - 1));
                      document.querySelector("main")?.scrollTo({ top: 0, behavior: "auto" });
                      window.scrollTo({ top: 0, behavior: "auto" });
                    }}
                    className="px-6 py-3 rounded-2xl bg-zinc-900 border border-white/10 text-sm font-bold text-zinc-200 disabled:opacity-40 hover:bg-zinc-800 hover:text-white transition-colors cursor-pointer"
                  >
                    ← Попередня сторінка
                  </button>
                  <span className="text-sm font-mono text-zinc-400">
                    Сторінка {categoryPage}
                  </span>
                  <button
                    data-tv-focusable
                    onClick={() => {
                      playButtonClickSound();
                      setCategoryItems([]);
                      setCategoryPage((p) => p + 1);
                      document.querySelector("main")?.scrollTo({ top: 0, behavior: "auto" });
                      window.scrollTo({ top: 0, behavior: "auto" });
                    }}
                    className="px-6 py-3 rounded-2xl bg-rose-600 hover:bg-rose-500 text-sm font-bold text-white shadow-lg transition-colors cursor-pointer"
                  >
                    Наступна сторінка →
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </main>
  );

  return (
    <div
      className={`h-screen overflow-hidden text-white flex flex-col font-sans selection:bg-rose-500/30 selection:text-white ${
        activePlayerDetails ? "bg-transparent" : "bg-[var(--bg-base,#000000)]"
      }`}
    >
      {layoutMode === "tv2" ? (
        <div className="flex-1 flex min-h-0 relative">
          {!isBackgroundHidden && (
            <SideNavRail
              activeTab={activeTab}
              onTabChange={handleTabChange}
              onOpenSearch={() => setIsSearchOpen(true)}
              onOpenMirrorModal={() => setIsMirrorModalOpen(true)}
              onOpenSettings={() => setIsMirrorModalOpen(true)}
              mirrorStatus={mirrorStatus}
              activeMirrorUrl={settings?.active_mirror || "https://rezka-tv.org"}
            />
          )}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            {mainContent}
          </div>
        </div>
      ) : (
        <>
          {!isBackgroundHidden && (
            <TopBar
              activeTab={activeTab}
              onTabChange={handleTabChange}
              onOpenSearch={() => setIsSearchOpen(true)}
              onOpenMirrorModal={() => setIsMirrorModalOpen(true)}
              onOpenSettings={() => setIsMirrorModalOpen(true)}
              mirrorStatus={mirrorStatus}
              activeMirrorUrl={settings?.active_mirror || "https://rezka-tv.org"}
            />
          )}
          {mainContent}
        </>
      )}

      {/* Media Details Modal (hidden while VideoPlayer is active so it never overlaps native video or steals Back) */}
      <MediaDetailsModal
        media={selectedMediaForDetails}
        isOpen={isDetailsOpen && !activePlayerDetails}
        onClose={() => setIsDetailsOpen(false)}
        onPlay={handleStartPlayback}
        isBookmarked={isCurrentBookmarked}
        onToggleBookmark={handleToggleBookmark}
        onSelectMedia={handleOpenDetails}
      />

      {/* Spotlight Search Modal */}
      <SearchModal
        isOpen={isSearchOpen && !activePlayerDetails}
        onClose={() => setIsSearchOpen(false)}
        onSelectMedia={handleOpenDetails}
      />

      {/* Mirror Manager & Network Settings Modal */}
      <MirrorModal
        isOpen={isMirrorModalOpen && !activePlayerDetails}
        onClose={() => setIsMirrorModalOpen(false)}
        onMirrorChanged={(newMirror) => {
          setSettings((prev) => (prev ? { ...prev, active_mirror: newMirror } : null));
          loadCatalog();
        }}
      />

      {/* Custom Cinema Video Player */}
      {activePlayerDetails && (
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
        />
      )}

      {/* Double-Back Exit Toast */}
      {exitToast && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 px-5 py-2.5 rounded-full bg-zinc-900/95 border border-white/15 text-sm font-semibold text-white shadow-2xl pointer-events-none">
          Натисніть «Назад» ще раз для виходу
        </div>
      )}

      {/* Release Notifications Toast Stack (for bookmarked titles that left "В очікуванні") */}
      {releaseNotifications.length > 0 && (
        <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-3 max-w-sm w-full pointer-events-none">
          {releaseNotifications.map((bm) => (
            <div
              key={bm.media_id}
              className="pointer-events-auto flex items-center gap-3.5 p-3.5 rounded-2xl bg-zinc-900/95 border border-emerald-500/40 shadow-2xl shadow-black/70 backdrop-blur-xl"
            >
              {bm.poster_url && (
                <img
                  src={bm.poster_url}
                  alt={bm.title}
                  className="w-11 h-16 object-cover rounded-lg border border-white/10 shrink-0"
                />
              )}
              <button
                data-tv-focusable
                className="flex-1 min-w-0 text-left focus:outline-none focus:ring-2 focus:ring-emerald-400 rounded-lg p-1 cursor-pointer"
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
              </button>
              <button
                data-tv-focusable
                onClick={() =>
                  setReleaseNotifications((prev) =>
                    prev.filter((item) => item.media_id !== bm.media_id)
                  )
                }
                title="Закрити"
                className="p-1.5 rounded-full text-zinc-400 hover:text-white hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-rose-500 transition-colors cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
