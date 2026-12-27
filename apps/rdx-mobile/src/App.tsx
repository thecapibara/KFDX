import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, RefreshCw, Search, Settings, Shuffle } from "lucide-react";
import type {
  Bookmark,
  EpisodeTab,
  MediaCard,
  MediaDetails,
  SeasonTab,
  StreamData,
  StreamQuality,
  SubtitleTrack,
  Translator,
  WatchProgress,
} from "@kfdx/tv-core";
import {
  BrandMark,
  MobileContinueCard,
  MobileDetailsView,
  MobileDownloadsView,
  MobileHero,
  MobileNav,
  MobilePlayer,
  MobilePosterCard,
  MobileSearchView,
  MobileSettingsModal,
  MobileSwimlane,
  mobilePlatform,
  useIsTablet,
  useOfflineDownloads,
  type MobileDownloadRecord,
  type MobileTab,
} from "@kfdx/mobile-shell";
import { mobileApi, setOnSyncDataMerged, syncController } from "./services/api";
import { RdxMirrorsSection } from "./components/RdxMirrorsSection";

const CATEGORIES: { id: string; label: string }[] = [
  { id: "films", label: "Фільми" },
  { id: "series", label: "Серіали" },
  { id: "cartoons", label: "Мультфільми" },
  { id: "animation", label: "Аніме" },
];

const GENRES: string[] = [
  "",
  "Бойовики",
  "Фантастика",
  "Фентезі",
  "Трилери",
  "Драми",
  "Комедії",
  "Детективи",
  "Пригоди",
  "Жахи",
  "Кримінал",
];

const SORTS: { id: string; label: string }[] = [
  { id: "last", label: "Останні" },
  { id: "popular", label: "Популярні" },
  { id: "watching", label: "Дивляться" },
  { id: "soon", label: "Очікуються" },
];

const BOOKMARK_TABS: { id: string; label: string }[] = [
  { id: "all", label: "Усі" },
  { id: "watching", label: "Дивлюсь" },
  { id: "planned", label: "Заплановано" },
  { id: "completed", label: "Переглянуто" },
  { id: "awaiting_release", label: "В очікуванні" },
];

interface ActivePlayback {
  mediaId: string;
  mediaUrl: string;
  title: string;
  subtitle?: string;
  posterUrl: string;
  qualities: StreamQuality[];
  subtitles: SubtitleTrack[];
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  referer?: string;
  translatorId?: string;
  translatorName?: string;
  season?: number | null;
  episode?: number | null;
  initialPosSec: number;
}

export default function App() {
  const isTablet = useIsTablet();
  const [activeTab, setActiveTab] = useState<MobileTab>("home");
  const [activeMirror, setActiveMirror] = useState(mobileApi.getActiveMirror);
  const [hidePremium, setHidePremium] = useState(mobileApi.getHidePremium);
  const [category, setCategory] = useState("films");
  const [genre, setGenre] = useState("");
  const [sort, setSort] = useState("last");
  const [page, setPage] = useState(1);
  const [hasMoreCat, setHasMoreCat] = useState(true);
  const [bookmarkTab, setBookmarkTab] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const catCacheRef = useRef<Map<string, MediaCard[]>>(new Map());

  const [homeItems, setHomeItems] = useState<MediaCard[]>([]);
  const [watchingItems, setWatchingItems] = useState<MediaCard[]>([]);
  const [catItems, setCatItems] = useState<MediaCard[]>([]);
  const [backdrops, setBackdrops] = useState<Record<string, string | null>>({});
  const [loadingHome, setLoadingHome] = useState(true);
  const [loadingCat, setLoadingCat] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);

  const [progress, setProgress] = useState<WatchProgress[]>(() => mobileApi.getWatchProgress());
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => mobileApi.getBookmarks());

  useEffect(() => {
    setOnSyncDataMerged(() => {
      setProgress(mobileApi.getWatchProgress());
      setBookmarks(mobileApi.getBookmarks());
    });
    syncController.syncNow().catch(() => {});
    const onVis = () => {
      if (document.visibilityState === "visible") {
        syncController.syncNow().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      setOnSyncDataMerged(null);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
  const [selectedMedia, setSelectedMedia] = useState<MediaCard | null>(null);
  const [autoOpenDownload, setAutoOpenDownload] = useState(false);
  const [playback, setPlayback] = useState<ActivePlayback | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exitToast, setExitToast] = useState(false);
  const lastBackAtRef = useRef(0);
  const fetchedBackdropsRef = useRef<Set<string>>(new Set());

  const downloads = useOfflineDownloads();
  const activeDownloadsCount = downloads.filter(
    (d) => d.status === "downloading" || d.status === "queued"
  ).length;

  const loadHome = useCallback(async (allowFailover = true) => {
    setLoadingHome(true);
    setHomeError(null);
    try {
      const [items, watching] = await Promise.all([
        mobileApi.getHomeCatalog("last", undefined, 1),
        mobileApi.getHomeCatalog("watching", undefined, 1).catch(() => [] as MediaCard[]),
      ]);
      if (items.length === 0 && allowFailover) {
        const rot = await mobileApi.smartSelectMirror();
        if (rot.switched) {
          setActiveMirror(rot.selected_mirror);
          catCacheRef.current.clear();
          const retryItems = await mobileApi.getHomeCatalog("last", undefined, 1);
          setHomeItems(retryItems);
          setWatchingItems(retryItems.slice(0, 8));
          return;
        }
      }
      setHomeItems(items);
      setWatchingItems(watching);
    } catch (e) {
      if (allowFailover) {
        try {
          const rot = await mobileApi.smartSelectMirror();
          if (rot.switched) {
            setActiveMirror(rot.selected_mirror);
            catCacheRef.current.clear();
            const retryItems = await mobileApi.getHomeCatalog("last", undefined, 1);
            setHomeItems(retryItems);
            setWatchingItems(retryItems.slice(0, 8));
            return;
          }
        } catch {}
      }
      setHomeError(e instanceof Error ? e.message : "Немає з'єднання з дзеркалами HDRezka");
    } finally {
      setLoadingHome(false);
    }
  }, []);

  useEffect(() => {
    loadHome(true);
  }, [loadHome]);

  const heroItems = useMemo(
    () => (watchingItems.length > 0 ? watchingItems : homeItems),
    [watchingItems, homeItems]
  );

  useEffect(() => {
    const hero = heroItems.slice(0, 6);
    if (hero.length === 0) return;
    hero.forEach((item) => {
      const key = item.id || item.url;
      if (fetchedBackdropsRef.current.has(key)) return;
      fetchedBackdropsRef.current.add(key);
      const year = item.misc_info?.match(/\b(19\d\d|20\d\d)\b/)?.[0];
      const mediaType: "movie" | "tv" =
        item.entity_type?.toLowerCase().includes("series") ||
        item.entity_type?.toLowerCase().includes("серіал") ||
        Boolean(item.series_info) ||
        item.url.includes("/series/")
          ? "tv"
          : "movie";
      mobileApi
        .getBackdrop(item.title, undefined, year, mediaType)
        .then((url) => setBackdrops((prev) => ({ ...prev, [key]: url || null })))
        .catch(() => setBackdrops((prev) => ({ ...prev, [key]: null })));
    });
  }, [heroItems]);

  useEffect(() => {
    if (selectedMedia || playback) return;
    return mobilePlatform.onBack(() => {
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (activeTab !== "home") {
        setActiveTab("home");
        return;
      }
      const now = Date.now();
      if (now - lastBackAtRef.current < 2000) {
        mobilePlatform.app.exit();
      } else {
        lastBackAtRef.current = now;
        setExitToast(true);
        window.setTimeout(() => setExitToast(false), 2000);
      }
    });
  }, [selectedMedia, playback, settingsOpen, activeTab]);

  const loadCategory = useCallback(
    async (targetPage = page, append = false) => {
      const key = `${activeMirror}|${category}|${genre}|${sort}`;
      if (!append && targetPage === 1 && catCacheRef.current.has(key)) {
        setCatItems(catCacheRef.current.get(key) || []);
        return;
      }
      setLoadingCat(true);
      try {
        const items = await mobileApi.getCategoryCatalog(
          category,
          genre || undefined,
          sort,
          targetPage
        );
        setHasMoreCat(items.length >= 8);
        setCatItems((prev) => {
          const next = append
            ? [...prev, ...items.filter((i) => !prev.some((p) => p.url === i.url))]
            : items;
          catCacheRef.current.set(key, next);
          return next;
        });
      } catch {
        if (!append) setCatItems([]);
        setHasMoreCat(false);
      } finally {
        setLoadingCat(false);
      }
    },
    [activeMirror, category, genre, sort, page]
  );

  useEffect(() => {
    if (activeTab === "catalog") {
      loadCategory(page, page > 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, activeMirror, category, genre, sort, page]);

  const filmsRow = useMemo(
    () =>
      homeItems
        .filter((i) => {
          const et = (i.entity_type || "").toLowerCase();
          return (
            !i.series_info &&
            !et.includes("сериал") &&
            !et.includes("серіал") &&
            !et.includes("аніме") &&
            !et.includes("аниме") &&
            !et.includes("мульт")
          );
        })
        .slice(0, 14),
    [homeItems]
  );

  const seriesRow = useMemo(
    () =>
      homeItems
        .filter((i) => {
          const et = (i.entity_type || "").toLowerCase();
          return (i.series_info || et.includes("сериал") || et.includes("серіал")) && !et.includes("аніме") && !et.includes("аниме");
        })
        .slice(0, 14),
    [homeItems]
  );

  const cartoonsRow = useMemo(
    () => homeItems.filter((i) => (i.entity_type || "").toLowerCase().includes("мульт")).slice(0, 14),
    [homeItems]
  );

  const animeRow = useMemo(
    () =>
      homeItems
        .filter((i) => {
          const et = (i.entity_type || "").toLowerCase();
          return et.includes("аніме") || et.includes("аниме");
        })
        .slice(0, 14),
    [homeItems]
  );

  const handleRandomPick = useCallback(() => {
    const pool = [...heroItems, ...homeItems];
    if (!pool.length) return;
    setAutoOpenDownload(false);
    setSelectedMedia(pool[Math.floor(Math.random() * pool.length)]);
  }, [heroItems, homeItems]);

  const handleStartPlayback = useCallback(
    (
      details: MediaDetails,
      streams: StreamData,
      translator?: Translator,
      season?: number,
      episode?: number,
      initialPosSec = 0
    ) => {
      if (!streams.qualities.length) return;
      setAutoOpenDownload(false);
      setPlayback({
        mediaId: details.id,
        mediaUrl: details.url,
        title: details.title,
        subtitle:
          season && episode
            ? `S${season}E${episode}${translator ? ` · ${translator.name}` : ""}`
            : translator?.name,
        posterUrl: details.poster,
        qualities: streams.qualities,
        subtitles: streams.subtitles || [],
        translators: hidePremium
          ? details.translators.filter((t) => !t.is_premium)
          : details.translators || [],
        seasons: details.seasons || [],
        episodes: details.episodes || [],
        referer: details.url,
        translatorId: translator?.id,
        translatorName: translator?.name,
        season: season ?? null,
        episode: episode ?? null,
        initialPosSec,
      });
    },
    [hidePremium]
  );

  const handlePlayOffline = useCallback((item: MobileDownloadRecord) => {
    let resumeSec = 0;
    if (item.season && item.episode) {
      const ep = mobileApi
        .getEpisodeProgress(item.mediaId)
        .find((e) => e.season === item.season && e.episode === item.episode);
      if (ep && ep.duration_sec > 0 && ep.position_sec / ep.duration_sec < 0.9) {
        resumeSec = ep.position_sec;
      }
    } else {
      const wp = mobileApi.getWatchProgress().find((p) => p.media_id === item.mediaId);
      if (wp && wp.duration_sec > 0 && wp.position_sec / wp.duration_sec < 0.9) {
        resumeSec = wp.position_sec;
      }
    }
    setPlayback({
      mediaId: item.mediaId,
      mediaUrl: item.mediaUrl,
      title: item.title,
      subtitle: `${item.quality} · Офлайн`,
      posterUrl: item.posterUrl,
      qualities: [
        {
          label: item.quality,
          hls_url: item.streamUrl.includes(".m3u8") ? item.streamUrl : null,
          mp4_url: item.streamUrl.includes(".m3u8") ? null : item.streamUrl,
        },
      ],
      subtitles: [],
      translators: [],
      seasons: [],
      episodes: [],
      referer: item.referer,
      translatorId: item.translatorId,
      translatorName: item.translatorName,
      season: item.season ?? null,
      episode: item.episode ?? null,
      initialPosSec: resumeSec,
    });
  }, []);

  const handleHeroDirectPlay = useCallback(
    async (card: MediaCard) => {
      try {
        const d = await mobileApi.getMediaDetails(card.url);
        const isSeries = d.seasons.length > 0 || d.episodes.length > 0;
        const avail = hidePremium ? d.translators.filter((t) => !t.is_premium) : d.translators;
        const tr = avail.find((t) => t.is_active) || avail[0];
        const s = await mobileApi.getStream(d.id, d.url, isSeries, tr?.id, 1, 1);
        if (s.qualities.length > 0) {
          handleStartPlayback(d, s, tr, isSeries ? 1 : undefined, isSeries ? 1 : undefined, 0);
          return;
        }
      } catch {}
      setAutoOpenDownload(false);
      setSelectedMedia(card);
    },
    [handleStartPlayback, hidePremium]
  );

  const handleResumeProgress = useCallback(
    async (item: WatchProgress) => {
      try {
        const d = await mobileApi.getMediaDetails(item.media_url);
        const isSeries = d.seasons.length > 0 || d.episodes.length > 0;
        const avail = hidePremium ? d.translators.filter((t) => !t.is_premium) : d.translators;
        const tr =
          avail.find((t) => t.id === item.translator_id) ||
          avail.find((t) => t.is_active) ||
          avail[0];
        const s = await mobileApi.getStream(
          d.id,
          d.url,
          isSeries,
          tr?.id,
          item.season || 1,
          item.episode || 1
        );
        handleStartPlayback(d, s, tr, item.season || undefined, item.episode || undefined, item.position_sec);
      } catch {
        setSelectedMedia({
          id: item.media_id,
          url: item.media_url,
          title: item.title,
          poster: item.poster_url,
          entity_type: item.media_type,
          series_info: item.season && item.episode ? `S${item.season}E${item.episode}` : null,
          misc_info: item.translator_name || "",
          rating: null,
        });
      }
    },
    [handleStartPlayback, hidePremium]
  );

  const handleToggleBookmark = useCallback((details: MediaDetails) => {
    const isSeries = details.seasons.length > 0 || details.episodes.length > 0;
    const next = mobileApi.toggleBookmark({
      media_id: details.id,
      media_type: isSeries ? "series" : "film",
      title: details.title,
      poster_url: details.poster,
      media_url: details.url,
      year_info: details.year || null,
      rating: details.imdb_rating || null,
      category: "watching",
      added_at: Math.floor(Date.now() / 1000),
    });
    setBookmarks(next);
  }, []);

  const isSelectedBookmarked = Boolean(
    selectedMedia && bookmarks.some((b) => b.media_id === selectedMedia.id)
  );

  return (
    <div
      className={`min-h-screen w-full text-white flex ${
        playback ? "bg-transparent" : "bg-[var(--bg-base)]"
      }`}
    >
      {!playback && (
        <MobileNav
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onOpenSettings={() => setSettingsOpen(true)}
          activeDownloadsCount={activeDownloadsCount}
          isTablet={isTablet}
        />
      )}

      <main
        className={`flex-1 min-w-0 overflow-y-auto overflow-x-hidden ${
          playback ? "hidden" : isTablet ? "pb-10" : "pb-20"
        }`}
      >
        {activeTab === "home" && (
          <div className="relative space-y-5">
            {!isTablet && (
              <header className="absolute top-0 inset-x-0 z-20 flex items-center justify-between px-4 pt-3 pb-6 safe-top">
                <div className="flex items-center gap-2 font-black text-lg tracking-tight text-white">
                  <BrandMark brandShort="RDX" className="w-6 h-6" />
                  <span>
                    RDX<span className="text-rose-500">.</span>
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRandomPick}
                    className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                    aria-label="Що подивитись?"
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => loadHome(false)}
                    className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                    aria-label="Оновити"
                  >
                    <RefreshCw className={`w-4 h-4 ${loadingHome ? "animate-spin" : ""}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("search")}
                    className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                    aria-label="Пошук"
                  >
                    <Search className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                    aria-label="Налаштування"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                </div>
              </header>
            )}

            {homeError ? (
              <div className="px-6 py-28 text-center space-y-3">
                <AlertCircle className="w-10 h-10 text-rose-500 mx-auto" />
                <h2 className="text-lg font-bold text-white">Дзеркало недоступне</h2>
                <p className="text-xs text-zinc-400 max-w-xs mx-auto">{homeError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => loadHome(true)}
                    className="px-4 py-2.5 rounded-xl bg-rose-600 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Автопошук дзеркала
                  </button>
                  <button
                    type="button"
                    onClick={() => setSettingsOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-white cursor-pointer"
                  >
                    Налаштування
                  </button>
                </div>
              </div>
            ) : (
              <>
                <MobileHero
                  items={heroItems}
                  backdrops={backdrops}
                  paused={activeTab !== "home" || Boolean(playback)}
                  onPlay={handleHeroDirectPlay}
                  onDownload={(card) => {
                    setAutoOpenDownload(true);
                    setSelectedMedia(card);
                  }}
                  onOpenDetails={(card) => {
                    setAutoOpenDownload(false);
                    setSelectedMedia(card);
                  }}
                />

                {progress.length > 0 && (
                  <MobileSwimlane title="Продовжити перегляд">
                    {progress.map((p) => (
                      <MobileContinueCard
                        key={p.media_id}
                        item={p}
                        onResume={handleResumeProgress}
                        onOpenDetails={(item) => {
                          setAutoOpenDownload(false);
                          setSelectedMedia({
                            id: item.media_id,
                            url: item.media_url,
                            title: item.title,
                            poster: item.poster_url,
                            entity_type: item.media_type,
                            series_info: item.season && item.episode ? `S${item.season}E${item.episode}` : null,
                            misc_info: item.translator_name || "",
                            rating: null,
                          });
                        }}
                        onRemove={(id) => setProgress(mobileApi.deleteWatchProgress(id))}
                        className="w-[126px] md:w-[148px] shrink-0 snap-start"
                      />
                    ))}
                  </MobileSwimlane>
                )}

                {loadingHome && homeItems.length === 0 ? (
                  <div className="px-4 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="w-full h-0 pb-[150%] rounded-2xl bg-zinc-900 animate-pulse" />
                    ))}
                  </div>
                ) : (
                  <>
                    <MobileSwimlane
                      title="Популярне сьогодні"
                      onMore={() => {
                        setGenre("");
                        setSort("popular");
                        setPage(1);
                        setActiveTab("catalog");
                      }}
                    >
                      {homeItems.slice(0, 14).map((card) => (
                        <MobilePosterCard
                          key={card.id || card.url}
                          card={card}
                          onSelect={setSelectedMedia}
                          className="w-[126px] md:w-[148px] shrink-0 snap-start"
                        />
                      ))}
                    </MobileSwimlane>
                    {filmsRow.length > 0 && (
                      <MobileSwimlane
                        title="Фільми"
                        onMore={() => {
                          setCategory("films");
                          setGenre("");
                          setPage(1);
                          setActiveTab("catalog");
                        }}
                      >
                        {filmsRow.map((card) => (
                          <MobilePosterCard
                            key={card.id || card.url}
                            card={card}
                            onSelect={setSelectedMedia}
                            className="w-[126px] md:w-[148px] shrink-0 snap-start"
                          />
                        ))}
                      </MobileSwimlane>
                    )}
                    {seriesRow.length > 0 && (
                      <MobileSwimlane
                        title="Серіали"
                        onMore={() => {
                          setCategory("series");
                          setGenre("");
                          setPage(1);
                          setActiveTab("catalog");
                        }}
                      >
                        {seriesRow.map((card) => (
                          <MobilePosterCard
                            key={card.id || card.url}
                            card={card}
                            onSelect={setSelectedMedia}
                            className="w-[126px] md:w-[148px] shrink-0 snap-start"
                          />
                        ))}
                      </MobileSwimlane>
                    )}
                    {cartoonsRow.length > 0 && (
                      <MobileSwimlane
                        title="Мультфільми"
                        onMore={() => {
                          setCategory("cartoons");
                          setGenre("");
                          setPage(1);
                          setActiveTab("catalog");
                        }}
                      >
                        {cartoonsRow.map((card) => (
                          <MobilePosterCard
                            key={card.id || card.url}
                            card={card}
                            onSelect={setSelectedMedia}
                            className="w-[126px] md:w-[148px] shrink-0 snap-start"
                          />
                        ))}
                      </MobileSwimlane>
                    )}
                    {animeRow.length > 0 && (
                      <MobileSwimlane
                        title="Аніме"
                        onMore={() => {
                          setCategory("animation");
                          setGenre("");
                          setPage(1);
                          setActiveTab("catalog");
                        }}
                      >
                        {animeRow.map((card) => (
                          <MobilePosterCard
                            key={card.id || card.url}
                            card={card}
                            onSelect={setSelectedMedia}
                            className="w-[126px] md:w-[148px] shrink-0 snap-start"
                          />
                        ))}
                      </MobileSwimlane>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "catalog" && (
          <div className="px-4 md:px-7 pt-3 pb-6 space-y-3 safe-top">
            <h1 className="text-2xl font-black tracking-tight text-white">Каталог</h1>
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-0.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCategory(c.id);
                    setPage(1);
                  }}
                  className={`px-4 py-2 rounded-full text-xs font-bold whitespace-nowrap border cursor-pointer ${
                    category === c.id
                      ? "bg-white text-zinc-950 border-white"
                      : "bg-[var(--bg-card)] border-[var(--border-subtle)] text-zinc-200"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {SORTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setSort(s.id);
                    setPage(1);
                  }}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap border cursor-pointer ${
                    sort === s.id
                      ? "bg-rose-600/20 border-rose-500 text-white"
                      : "bg-white/[0.03] border-white/10 text-zinc-400"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
              {GENRES.map((g) => (
                <button
                  key={g || "all"}
                  type="button"
                  onClick={() => {
                    setGenre(g);
                    setPage(1);
                  }}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap border cursor-pointer ${
                    genre === g
                      ? "bg-white/15 border-white/40 text-white"
                      : "bg-transparent border-white/10 text-zinc-400"
                  }`}
                >
                  {g || "Усі жанри"}
                </button>
              ))}
            </div>
            {loadingCat && catItems.length === 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="w-full h-0 pb-[150%] rounded-2xl bg-zinc-900 animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                  {catItems.map((card) => (
                    <MobilePosterCard
                      key={card.id || card.url}
                      card={card}
                      onSelect={setSelectedMedia}
                    />
                  ))}
                </div>
                {hasMoreCat && (
                  <div className="flex justify-center pt-4">
                    <button
                      type="button"
                      disabled={loadingCat}
                      onClick={() => setPage((p) => p + 1)}
                      className="px-6 py-2.5 rounded-2xl bg-rose-600 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                    >
                      {loadingCat ? "Завантаження..." : "Завантажити ще"}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "search" && (
          <MobileSearchView
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onSearch={mobileApi.searchMedia}
            onAutocomplete={mobileApi.searchAutocomplete}
            onSelectCard={setSelectedMedia}
          />
        )}

        {activeTab === "downloads" && (
          <MobileDownloadsView items={downloads} onPlayOffline={handlePlayOffline} />
        )}

        {activeTab === "bookmarks" && (
          <div className="px-4 md:px-7 pt-3 pb-6 space-y-4 safe-top">
            <h1 className="text-2xl font-black tracking-tight text-white">Закладки</h1>
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {BOOKMARK_TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBookmarkTab(t.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border cursor-pointer ${
                    bookmarkTab === t.id
                      ? "bg-white text-zinc-950 border-white"
                      : "bg-[var(--bg-card)] border-[var(--border-subtle)] text-zinc-300"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {bookmarks.filter((b) => bookmarkTab === "all" || b.category === bookmarkTab).length === 0 ? (
              <div className="py-16 text-center text-sm text-zinc-500">
                Поки що немає збережених фільмів чи серіалів
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
                {bookmarks
                  .filter((b) => bookmarkTab === "all" || b.category === bookmarkTab)
                  .map((bm) => (
                    <MobilePosterCard
                      key={bm.media_id}
                      card={{
                        id: bm.media_id,
                        url: bm.media_url,
                        title: bm.title,
                        poster: bm.poster_url,
                        entity_type: bm.media_type,
                        series_info: null,
                        misc_info: bm.year_info || "",
                        rating: bm.rating || null,
                      }}
                      onSelect={setSelectedMedia}
                      onRemove={(id) => {
                        const target = bookmarks.find((b) => b.media_id === id);
                        if (target) setBookmarks(mobileApi.setBookmarkCategory(target, null));
                      }}
                    />
                  ))}
              </div>
            )}
          </div>
        )}
      </main>

      {selectedMedia && !playback && (
        <MobileDetailsView
          media={selectedMedia}
          initialBackdrop={backdrops[selectedMedia.id || selectedMedia.url] ?? null}
          autoOpenDownload={autoOpenDownload}
          loadDetails={(c) => mobileApi.getMediaDetails(c.url)}
          loadEpisodes={mobileApi.getEpisodes}
          loadStream={mobileApi.getStream}
          savedProgress={progress.find((p) => p.media_id === selectedMedia.id) || null}
          episodeProgress={mobileApi.getEpisodeProgress(selectedMedia.id)}
          isBookmarked={isSelectedBookmarked}
          bookmarkCategory={bookmarks.find((b) => b.media_id === selectedMedia.id)?.category || null}
          onToggleBookmark={handleToggleBookmark}
          onSetBookmark={(details, cat) => {
            const isSeries = details.seasons.length > 0 || details.episodes.length > 0;
            setBookmarks(
              mobileApi.setBookmarkCategory(
                {
                  media_id: details.id,
                  media_type: isSeries ? "series" : "film",
                  title: details.title,
                  poster_url: details.poster,
                  media_url: details.url,
                  year_info: details.year || null,
                  rating: details.imdb_rating || null,
                  category: cat || "watching",
                  added_at: Math.floor(Date.now() / 1000),
                },
                cat
              )
            );
          }}
          onSelectMedia={(card) => {
            setAutoOpenDownload(false);
            setSelectedMedia(card);
          }}
          searchRelated={mobileApi.searchMedia}
          hidePremium={hidePremium}
          onClose={() => {
            setAutoOpenDownload(false);
            setSelectedMedia(null);
          }}
          onPlay={(d, s, tr, se, ep, resumeSec = 0) => {
            setAutoOpenDownload(false);
            handleStartPlayback(d, s, tr, se, ep, resumeSec);
          }}
        />
      )}

      {playback && (
        <MobilePlayer
          title={playback.title}
          subtitle={playback.subtitle}
          qualities={playback.qualities}
          subtitles={playback.subtitles}
          translators={playback.translators}
          activeTranslatorId={playback.translatorId}
          onTranslatorChange={async (tr, curSec) => {
            const isSeries = playback.episodes.length > 0 || playback.seasons.length > 0;
            const s = await mobileApi.getStream(
              playback.mediaId,
              playback.mediaUrl,
              isSeries,
              tr.id,
              playback.season || 1,
              playback.episode || 1
            );
            if (!s.qualities.length) return;
            setPlayback((prev) =>
              prev
                ? {
                    ...prev,
                    qualities: s.qualities,
                    subtitles: s.subtitles || [],
                    translatorId: tr.id,
                    translatorName: tr.name,
                    subtitle:
                      prev.season && prev.episode
                        ? `S${prev.season}E${prev.episode} · ${tr.name}`
                        : tr.name,
                    initialPosSec: curSec,
                  }
                : prev
            );
          }}
          seasons={playback.seasons}
          episodes={playback.episodes}
          activeSeason={playback.season}
          activeEpisode={playback.episode}
          episodeProgress={mobileApi.getEpisodeProgress(playback.mediaId)}
          onEpisodeChange={async (se, ep) => {
            const s = await mobileApi.getStream(
              playback.mediaId,
              playback.mediaUrl,
              true,
              playback.translatorId,
              se,
              ep
            );
            if (!s.qualities.length) return;
            const savedEp = mobileApi
              .getEpisodeProgress(playback.mediaId)
              .find((e) => e.season === se && e.episode === ep);
            const resumeSec =
              savedEp && savedEp.duration_sec > 0 && savedEp.position_sec / savedEp.duration_sec < 0.9
                ? savedEp.position_sec
                : 0;
            setPlayback((prev) =>
              prev
                ? {
                    ...prev,
                    qualities: s.qualities,
                    subtitles: s.subtitles || [],
                    season: se,
                    episode: ep,
                    subtitle: `S${se}E${ep}${prev.translatorName ? ` · ${prev.translatorName}` : ""}`,
                    initialPosSec: resumeSec,
                  }
                : prev
            );
          }}
          referer={playback.referer}
          initialPositionSec={playback.initialPosSec}
          onSaveProgress={(posSec, durSec) => {
            mobileApi.saveWatchProgress({
              media_id: playback.mediaId,
              media_type: playback.season ? "series" : "film",
              title: playback.title,
              orig_title: null,
              poster_url: playback.posterUrl,
              media_url: playback.mediaUrl,
              translator_id: playback.translatorId || "",
              translator_name: playback.translatorName || "",
              season: playback.season ?? null,
              episode: playback.episode ?? null,
              position_sec: posSec,
              duration_sec: durSec,
              updated_at: Math.floor(Date.now() / 1000),
            });
          }}
          onClose={() => {
            setPlayback(null);
            setProgress(mobileApi.getWatchProgress());
          }}
        />
      )}

      <MobileSettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onCheckSources={mobileApi.checkSourcesHealth}
        onClearHistory={() => {
          mobileApi.clearWatchProgress();
          setProgress([]);
        }}
        syncController={syncController}
        extraSections={
          <RdxMirrorsSection
            activeMirror={activeMirror}
            onMirrorChanged={(m) => {
              setActiveMirror(m);
              catCacheRef.current.clear();
              loadHome(false);
            }}
            hidePremium={hidePremium}
            onHidePremiumChange={setHidePremium}
          />
        }
      />

      {exitToast && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[80] px-4 py-2 rounded-full bg-zinc-900/95 border border-white/15 text-xs font-semibold text-white shadow-xl pointer-events-none">
          Натисніть «Назад» ще раз для виходу
        </div>
      )}
    </div>
  );
}
