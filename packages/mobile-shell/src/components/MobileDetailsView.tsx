import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Download,
  Loader2,
  Mic,
  Play,
  Share2,
  Star,
  Wifi,
  X,
} from "lucide-react";
import {
  getBackdrop,
  getTmdbRecommendations,
  ukrainizeInfoKey,
  ukrainizeInfoValue,
  type EpisodeProgress,
  type EpisodeTab,
  type EpisodesData,
  type MediaCard,
  type MediaDetails,
  type StreamData,
  type StreamQuality,
  type Translator,
  type WatchProgress,
} from "@kfdx/tv-core";
import {
  enqueueBatchDownloads,
  enqueueDownload,
  useOfflineDownloads,
} from "../services/downloads";
import {
  getPreferredQuality,
  getPreferredTranslator,
  getWifiOnlyDownloads,
  setWifiOnlyDownloads,
} from "../services/theme";
import { mobilePlatform } from "../platform/bridge";
import { MobilePosterCard } from "./MobilePosterCard";

interface MobileDetailsViewProps {
  media: MediaCard;
  initialBackdrop?: string | null;
  autoOpenDownload?: boolean;
  loadDetails: (card: MediaCard) => Promise<MediaDetails>;
  loadEpisodes?: (mediaId: string, url: string, translatorId: string) => Promise<EpisodesData>;
  loadStream: (
    mediaId: string,
    url: string,
    isSeries: boolean,
    translatorId?: string,
    season?: number,
    episode?: number
  ) => Promise<StreamData>;
  savedProgress?: WatchProgress | null;
  episodeProgress?: EpisodeProgress[];
  isBookmarked: boolean;
  bookmarkCategory?: string | null;
  onToggleBookmark: (details: MediaDetails) => void;
  onSetBookmark?: (details: MediaDetails, category: string | null) => void;
  onSelectMedia?: (card: MediaCard) => void;
  searchRelated?: (q: string) => Promise<MediaCard[]>;
  hidePremium?: boolean;
  onClose: () => void;
  onPlay: (
    details: MediaDetails,
    streams: StreamData,
    translator?: Translator,
    season?: number,
    episode?: number,
    initialPosSec?: number
  ) => void;
}

const BOOKMARK_CATS: { id: string; label: string }[] = [
  { id: "watching", label: "Дивлюсь" },
  { id: "planned", label: "Заплановано" },
  { id: "completed", label: "Переглянуто" },
  { id: "awaiting_release", label: "В очікуванні" },
];

const relatedCache = new Map<string, MediaCard[]>();

function fmtTime(sec: number): string {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

export const MobileDetailsView: React.FC<MobileDetailsViewProps> = ({
  media,
  initialBackdrop = null,
  autoOpenDownload = false,
  loadDetails,
  loadEpisodes,
  loadStream,
  savedProgress = null,
  episodeProgress = [],
  isBookmarked,
  bookmarkCategory = null,
  onToggleBookmark,
  onSetBookmark,
  onSelectMedia,
  searchRelated,
  hidePremium = false,
  onClose,
  onPlay,
}) => {
  const [details, setDetails] = useState<MediaDetails | null>(null);
  const [backdropUrl, setBackdropUrl] = useState<string | null>(initialBackdrop);
  const [descExpanded, setDescExpanded] = useState(false);
  const [infoExpanded, setInfoExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingEpisodes, setLoadingEpisodes] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [translator, setTranslator] = useState<Translator | undefined>();
  const [seasons, setSeasons] = useState<MediaDetails["seasons"]>([]);
  const [episodes, setEpisodes] = useState<EpisodeTab[]>([]);
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [playingNow, setPlayingNow] = useState(false);
  const [related, setRelated] = useState<MediaCard[]>([]);
  const [relatedVisible, setRelatedVisible] = useState(false);
  const [bmSheetOpen, setBmSheetOpen] = useState(false);
  const [batchDownloading, setBatchDownloading] = useState(false);
  const [shareToast, setShareToast] = useState<string | null>(null);

  const loadDetailsRef = useRef(loadDetails);
  loadDetailsRef.current = loadDetails;
  const searchRelatedRef = useRef(searchRelated);
  searchRelatedRef.current = searchRelated;
  const savedProgressRef = useRef(savedProgress);
  savedProgressRef.current = savedProgress;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const relatedSentinelRef = useRef<HTMLDivElement | null>(null);

  // Download Bottom Sheet
  const [dlSheetOpen, setDlSheetOpen] = useState(false);
  const [dlEpisode, setDlEpisode] = useState<{ season?: number; episode?: number }>({});
  const [dlStreams, setDlStreams] = useState<StreamQuality[]>([]);
  const [dlSelected, setDlSelected] = useState<StreamQuality | null>(null);
  const [dlLoading, setDlLoading] = useState(false);
  const [wifiOnly, setWifiOnly] = useState(getWifiOnlyDownloads);

  const downloads = useOfflineDownloads();

  // Lock background scroll while Details overlay is open
  useEffect(() => {
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, []);

  useEffect(() => {
    setDescExpanded(false);
    setInfoExpanded(false);
    setBackdropUrl(initialBackdrop);
    setDetails(null);
    setTranslator(undefined);
    setSeasons([]);
    setEpisodes([]);
    setRelated([]);
    setRelatedVisible(false);
    setPlayingNow(false);
    setDlSheetOpen(false);
    setBmSheetOpen(false);
    setShareToast(null);
  }, [media.url, media.id, initialBackdrop]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const currentMedia = mediaRef.current;
    loadDetailsRef
      .current(currentMedia)
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        setSeasons(d.seasons);
        setEpisodes(d.episodes);
        setRelated(d.related || []);

        const availTr = hidePremium
          ? d.translators.filter((t) => !t.is_premium)
          : d.translators;
        const prefName = getPreferredTranslator().toLowerCase();
        const prog = savedProgressRef.current;
        const restoredTr =
          (prog?.translator_id &&
            availTr.find((t) => t.id === prog.translator_id)) ||
          (prefName && availTr.find((t) => t.name.toLowerCase().includes(prefName))) ||
          availTr.find((t) => t.is_active) ||
          availTr[0];
        setTranslator(restoredTr);

        if (prog?.season) {
          setSeason(prog.season);
        } else if (d.seasons.length > 0) {
          setSeason(parseInt(d.seasons[0].id, 10) || 1);
        }
        if (prog?.episode) {
          setEpisode(prog.episode);
        } else if (d.episodes.length > 0) {
          setEpisode(parseInt(d.episodes[0].episode_id, 10) || 1);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Помилка завантаження");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [media.url, media.id, hidePremium]);

  // Lazy TMDB backdrop fetch (wait for details so orig_title & info_table year are available)
  useEffect(() => {
    if (backdropUrl || loading) return;
    let cancelled = false;
    const title = details?.title || media.title;
    const explicitOrig =
      details?.orig_title || (media as MediaCard & { orig_title?: string }).orig_title;
    const origTitle =
      explicitOrig ||
      media.misc_info
        ?.split("•")
        .map((p) => p.trim())
        .find((p) => /[a-zA-Z]{2,}/.test(p) && !/^(19|20)\d\d$/.test(p));
    const infoYear = details?.info_table
      ?.find(([k]) => {
        const lk = k.toLowerCase();
        return lk.includes("рік") || lk.includes("год") || lk.includes("дата");
      })?.[1]
      ?.match(/\b(19\d\d|20\d\d)\b/)?.[0];
    const year = details?.year || infoYear || media.misc_info?.match(/\b(19\d\d|20\d\d)\b/)?.[0];
    const mediaType: "movie" | "tv" =
      (details && (details.seasons.length > 0 || details.episodes.length > 0)) ||
      media.entity_type?.toLowerCase().includes("series") ||
      media.entity_type?.toLowerCase().includes("серіал") ||
      Boolean(media.series_info) ||
      media.url.includes("/series/")
        ? "tv"
        : "movie";
    getBackdrop(title, origTitle, year, mediaType)
      .then((url) => {
        if (!cancelled && url) setBackdropUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [media, details, loading, backdropUrl]);

  // Observe sentinel so TMDB recommendations only fire when user scrolls near "Схожі"
  useEffect(() => {
    if (!details || (details.related && details.related.length > 0)) return;
    const node = relatedSentinelRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setRelatedVisible(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setRelatedVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: "240px" }
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [details]);

  // Lazy TMDB related fallback if provider returned none
  useEffect(() => {
    if (!details || (details.related && details.related.length > 0) || !searchRelatedRef.current) {
      return;
    }
    const cacheKey = details.id || details.url;
    const cached = relatedCache.get(cacheKey);
    if (cached) {
      setRelated(cached);
      return;
    }
    if (!relatedVisible) return;

    let cancelled = false;
    const mt: "movie" | "tv" =
      details.seasons.length > 0 || details.episodes.length > 0 ? "tv" : "movie";
    getTmdbRecommendations(
      details.title,
      details.orig_title || undefined,
      details.year,
      mt,
      details.id,
      (q) => searchRelatedRef.current!(q),
      {
        limit: 5,
        concurrency: 1,
        delayMs: 250,
        isCancelled: () => cancelled,
      }
    )
      .then((items) => {
        if (cancelled) return;
        if (relatedCache.size >= 50) {
          const oldest = relatedCache.keys().next().value;
          if (oldest !== undefined) relatedCache.delete(oldest);
        }
        relatedCache.set(cacheKey, items);
        if (items.length > 0) setRelated(items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [details, relatedVisible]);

  useEffect(() => {
    if (autoOpenDownload && details && !loading) {
      openDownloadSheet(isSeries ? season : undefined, isSeries ? episode : undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenDownload, details, loading]);

  useEffect(() => {
    return mobilePlatform.onBack(() => {
      if (dlSheetOpen) setDlSheetOpen(false);
      else if (bmSheetOpen) setBmSheetOpen(false);
      else onCloseRef.current();
    });
  }, [dlSheetOpen, bmSheetOpen]);

  const inferredSeries =
    Boolean(media.series_info) ||
    media.entity_type?.toLowerCase().includes("series") ||
    media.entity_type?.toLowerCase().includes("серіал") ||
    media.url.includes("/series/");
  const isSeries = details
    ? seasons.length > 0 || episodes.length > 0 || inferredSeries
    : inferredSeries;

  const seasonEpisodes: EpisodeTab[] = episodes.filter(
    (ep) => String(ep.season_id) === String(season)
  );

  const visibleTranslators = details
    ? hidePremium
      ? details.translators.filter((t) => !t.is_premium)
      : details.translators
    : [];

  const handleTranslatorSwitch = async (tr: Translator) => {
    setTranslator(tr);
    if (!details || !loadEpisodes || !isSeries) return;
    setLoadingEpisodes(true);
    try {
      const data = await loadEpisodes(details.id, details.url, tr.id);
      if (data.seasons.length > 0) setSeasons(data.seasons);
      if (data.episodes.length > 0) setEpisodes(data.episodes);
      const hasSeason = data.seasons.some((s) => (parseInt(s.id, 10) || 1) === season);
      const nextSeason = hasSeason ? season : parseInt(data.seasons[0]?.id || "1", 10) || 1;
      setSeason(nextSeason);
      const epInSeason = data.episodes.filter((e) => String(e.season_id) === String(nextSeason));
      const hasEp = epInSeason.some((e) => (parseInt(e.episode_id, 10) || 1) === episode);
      if (!hasEp && epInSeason.length > 0) {
        setEpisode(parseInt(epInSeason[0].episode_id, 10) || 1);
      }
    } catch {}
    finally {
      setLoadingEpisodes(false);
    }
  };

  const getResumeSecFor = (s: number, e: number): number => {
    if (isSeries) {
      const ep = episodeProgress.find((p) => p.season === s && p.episode === e);
      if (ep && ep.duration_sec > 0 && ep.position_sec / ep.duration_sec < 0.9) {
        return ep.position_sec;
      }
      if (
        savedProgress?.season === s &&
        savedProgress?.episode === e &&
        savedProgress.duration_sec > 0 &&
        savedProgress.position_sec / savedProgress.duration_sec < 0.9
      ) {
        return savedProgress.position_sec;
      }
      return 0;
    }
    if (
      savedProgress &&
      savedProgress.duration_sec > 0 &&
      savedProgress.position_sec / savedProgress.duration_sec < 0.9
    ) {
      return savedProgress.position_sec;
    }
    return 0;
  };

  const handlePlay = async (s = season, e = episode) => {
    if (!details || playingNow) return;
    setPlayingNow(true);
    try {
      const data = await loadStream(
        details.id,
        details.url,
        isSeries,
        translator?.id,
        isSeries ? s : undefined,
        isSeries ? e : undefined
      );
      const resumeSec = getResumeSecFor(s, e);
      onPlay(
        { ...details, seasons, episodes },
        data,
        translator,
        isSeries ? s : undefined,
        isSeries ? e : undefined,
        resumeSec
      );
    } catch (err) {
      setShareToast(err instanceof Error ? err.message : "Потік недоступний");
      window.setTimeout(() => setShareToast(null), 3500);
    } finally {
      setPlayingNow(false);
    }
  };

  const openDownloadSheet = async (s?: number, e?: number) => {
    if (!details) return;
    setDlEpisode({ season: s, episode: e });
    setDlSheetOpen(true);
    setDlLoading(true);
    setDlStreams([]);
    setDlSelected(null);
    try {
      const data = await loadStream(
        details.id,
        details.url,
        isSeries,
        translator?.id,
        isSeries ? s : undefined,
        isSeries ? e : undefined
      );
      setDlStreams(data.qualities);
      const prefQ = getPreferredQuality();
      const target = prefQ !== "auto" ? prefQ.replace("p", "") : "720";
      const preferred =
        data.qualities.find((q) => q.label.includes(target)) || data.qualities[0] || null;
      setDlSelected(preferred);
    } catch {
      setDlStreams([]);
    } finally {
      setDlLoading(false);
    }
  };

  const confirmDownload = () => {
    if (!details || !dlSelected) return;
    const url = dlSelected.hls_url || dlSelected.mp4_url || "";
    if (!url) return;
    const key = isSeries
      ? `${details.id}_${translator?.id || "d"}_s${dlEpisode.season}_e${dlEpisode.episode}`
      : `${details.id}_${translator?.id || "d"}`;
    enqueueDownload({
      id: key,
      mediaId: details.id,
      title: details.title,
      posterUrl: details.poster,
      mediaUrl: details.url,
      streamUrl: url,
      referer: details.url,
      quality: dlSelected.label,
      translatorId: translator?.id,
      translatorName: translator?.name,
      season: isSeries ? dlEpisode.season : null,
      episode: isSeries ? dlEpisode.episode : null,
    });
    setDlSheetOpen(false);
  };

  const handleDownloadSeason = async () => {
    if (!details || batchDownloading || !seasonEpisodes.length) return;
    setBatchDownloading(true);
    const prefQ = getPreferredQuality();
    const target = prefQ !== "auto" ? prefQ.replace("p", "") : "720";
    try {
      const records: Parameters<typeof enqueueBatchDownloads>[0] = [];
      for (const ep of seasonEpisodes) {
        const eNum = parseInt(ep.episode_id, 10) || 1;
        try {
          const data = await loadStream(details.id, details.url, true, translator?.id, season, eNum);
          const q = data.qualities.find((x) => x.label.includes(target)) || data.qualities[0];
          const url = q?.hls_url || q?.mp4_url || "";
          if (!url) continue;
          records.push({
            id: `${details.id}_${translator?.id || "d"}_s${season}_e${eNum}`,
            mediaId: details.id,
            title: details.title,
            posterUrl: details.poster,
            mediaUrl: details.url,
            streamUrl: url,
            referer: details.url,
            quality: q.label,
            translatorId: translator?.id,
            translatorName: translator?.name,
            season,
            episode: eNum,
          });
        } catch {}
      }
      if (records.length > 0) {
        enqueueBatchDownloads(records);
        setShareToast(`Додано ${records.length} серій у чергу`);
        window.setTimeout(() => setShareToast(null), 2200);
      }
    } finally {
      setBatchDownloading(false);
    }
  };

  const handleShare = async () => {
    const shareTitle = details?.title || media.title;
    const shareUrl = details?.url || media.url;
    try {
      if (navigator.share) {
        await navigator.share({ title: shareTitle, url: shareUrl });
        return;
      }
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setShareToast("Посилання скопійовано");
        window.setTimeout(() => setShareToast(null), 2000);
      }
    } catch {}
  };

  const hasStreams = Boolean(
    details &&
      (details.translators.length > 0 || (details.initial_streams?.qualities.length || 0) > 0)
  );
  const resumeSecPrimary = getResumeSecFor(season, episode);

  return (
    <div className="fixed inset-0 z-50 bg-[var(--bg-base)] overflow-y-auto overscroll-contain no-scrollbar safe-bottom">
      {/* Backdrop */}
      <div className="relative w-full h-[270px] sm:h-[310px] overflow-hidden bg-zinc-950">
        <img
          src={backdropUrl || details?.high_res_poster || details?.poster || media.poster}
          alt={details?.title || media.title}
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-[center_20%]"
        />
        <div className="absolute inset-0 bg-black/15 pointer-events-none" />
        <div className="absolute top-0 inset-x-0 h-24 bg-gradient-to-b from-[var(--bg-base)]/90 via-[var(--bg-base)]/35 to-transparent pointer-events-none" />
        <div className="absolute bottom-0 inset-x-0 h-40 bg-gradient-to-t from-[var(--bg-base)] via-[var(--bg-base)]/75 to-transparent pointer-events-none" />
        <div className="absolute top-0 inset-x-0 px-4 pb-4 flex items-center justify-between safe-top">
          <button
            type="button"
            onClick={onClose}
            aria-label="Назад"
            className="w-10 h-10 rounded-full bg-black/55 border border-white/15 flex items-center justify-center text-white cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              aria-label="Поділитися"
              className="w-10 h-10 rounded-full bg-black/55 border border-white/15 flex items-center justify-center text-white cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
            </button>
            {details && (
              <button
                type="button"
                onClick={() => (onSetBookmark ? setBmSheetOpen(true) : onToggleBookmark(details))}
                aria-label="Закладка"
                className={`w-10 h-10 rounded-full border flex items-center justify-center cursor-pointer ${
                  isBookmarked
                    ? "bg-amber-500/25 border-amber-400/50 text-amber-300"
                    : "bg-black/55 border-white/15 text-white"
                }`}
              >
                <Bookmark className={`w-5 h-5 ${isBookmarked ? "fill-amber-300" : ""}`} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="px-4 md:px-8 -mt-12 relative z-10 space-y-4 pb-10 max-w-3xl">
        {shareToast && (
          <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-xs font-semibold text-emerald-200 text-center">
            {shareToast}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold uppercase">
            {isSeries ? "Серіал" : "Фільм"}
          </span>
          {(details?.imdb_rating || media.rating) && (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/35 text-amber-300 text-[10px] font-bold">
              <Star className="w-3 h-3 fill-amber-300" />
              IMDb {details?.imdb_rating || media.rating}
            </span>
          )}
          {details?.kp_rating && (
            <span className="px-2 py-0.5 rounded-md bg-orange-500/20 border border-orange-500/35 text-orange-300 text-[10px] font-bold">
              KP {details.kp_rating}
            </span>
          )}
          {media.misc_info && (
            <span className="text-[11px] text-zinc-300">{media.misc_info}</span>
          )}
        </div>

        <div className="space-y-0.5">
          <h1 className="text-2xl sm:text-3xl font-black text-white leading-tight">
            {details?.title || media.title}
          </h1>
          {details?.orig_title && (
            <p className="text-xs text-zinc-400">{details.orig_title}</p>
          )}
        </div>

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-zinc-400 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-rose-500" />
            Завантаження...
          </div>
        ) : error ? (
          <div className="p-4 rounded-2xl bg-rose-950/35 border border-rose-500/30 text-sm text-rose-200">
            {error}
          </div>
        ) : details ? (
          <>
            <div className="flex items-center gap-2.5">
              {hasStreams ? (
                <>
                  <button
                    type="button"
                    disabled={playingNow}
                    onClick={() => handlePlay(season, episode)}
                    className="flex-1 h-12 rounded-2xl bg-rose-600 active:scale-[0.98] text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  >
                    {playingNow ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Play className="w-4 h-4 fill-current" />
                    )}
                    <span>
                      {resumeSecPrimary > 0
                        ? isSeries
                          ? `Продовжити S${season}E${episode} · ${fmtTime(resumeSecPrimary)}`
                          : `Продовжити · ${fmtTime(resumeSecPrimary)}`
                        : isSeries
                          ? `Дивитися S${season}E${episode}`
                          : "Дивитися"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openDownloadSheet(isSeries ? season : undefined, isSeries ? episode : undefined)
                    }
                    aria-label="Завантажити для офлайну"
                    className="w-12 h-12 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-white flex items-center justify-center shrink-0 active:scale-95 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <div className="flex-1 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-sm flex items-center justify-center gap-2">
                  <Clock className="w-4 h-4" />
                  <span>Очікується реліз</span>
                </div>
              )}
            </div>

            {/* Voiceover selector */}
            {visibleTranslators.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                  <Mic className="w-3.5 h-3.5 text-rose-400" />
                  Озвучка
                  {loadingEpisodes && <Loader2 className="w-3 h-3 animate-spin text-rose-400" />}
                </div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {visibleTranslators.map((tr) => {
                    const active = translator?.id === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => handleTranslatorSwitch(tr)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border flex items-center gap-1.5 cursor-pointer ${
                          active
                            ? "bg-rose-600/20 border-rose-500 text-white"
                            : "bg-[var(--bg-card)] border-[var(--border-subtle)] text-zinc-300"
                        }`}
                      >
                        {tr.is_premium && <Crown className="w-3 h-3 text-amber-400 shrink-0" />}
                        <span>{tr.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {details.description && (
              <div className="space-y-1">
                <p
                  className={`text-sm text-zinc-300 leading-relaxed ${
                    descExpanded ? "" : "line-clamp-3"
                  }`}
                >
                  {details.description}
                </p>
                {details.description.length > 150 && (
                  <button
                    type="button"
                    onClick={() => setDescExpanded((v) => !v)}
                    className="text-xs font-semibold text-rose-400 cursor-pointer"
                  >
                    {descExpanded ? "Згорнути" : "Читати далі"}
                  </button>
                )}
              </div>
            )}

            {/* Collapsible metadata table */}
            {details.info_table && details.info_table.length > 0 && (
              <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setInfoExpanded((v) => !v)}
                  className="w-full px-4 py-3 flex items-center justify-between text-xs font-bold text-zinc-200 cursor-pointer"
                >
                  <span>Деталі та актори</span>
                  {infoExpanded ? (
                    <ChevronUp className="w-4 h-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-zinc-400" />
                  )}
                </button>
                {infoExpanded && (
                  <div className="px-4 pb-3 space-y-2 border-t border-white/5 pt-2.5">
                    {details.info_table.map(([k, v]) => (
                      <div key={k} className="grid grid-cols-[110px_1fr] gap-2 text-xs">
                        <span className="text-zinc-500">{ukrainizeInfoKey(k)}</span>
                        <span className="text-zinc-200">{ukrainizeInfoValue(k, v)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Seasons & Episodes */}
            {isSeries && (
              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between gap-2">
                  {seasons.length > 0 ? (
                    <div className="flex gap-2 overflow-x-auto no-scrollbar">
                      {seasons.map((s) => {
                        const sNum = parseInt(s.id, 10) || 1;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setSeason(sNum);
                              setEpisode(1);
                            }}
                            className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer ${
                              season === sNum
                                ? "bg-white text-zinc-950"
                                : "bg-[var(--bg-card)] border border-[var(--border-subtle)] text-zinc-300"
                            }`}
                          >
                            {s.title}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div />
                  )}
                  {seasonEpisodes.length > 1 && (
                    <button
                      type="button"
                      disabled={batchDownloading}
                      onClick={handleDownloadSeason}
                      className="px-3 py-1.5 rounded-full bg-white/10 border border-white/15 text-[11px] font-bold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {batchDownloading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      <span>Весь сезон</span>
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {seasonEpisodes.map((ep) => {
                    const eNum = parseInt(ep.episode_id, 10) || 1;
                    const dl = downloads.find(
                      (d) =>
                        d.mediaId === details.id &&
                        d.season === season &&
                        d.episode === eNum &&
                        (!translator?.id || !d.translatorId || d.translatorId === translator.id)
                    );
                    const epProg = episodeProgress.find(
                      (p) => p.season === season && p.episode === eNum
                    );
                    const pct =
                      epProg && epProg.duration_sec > 0
                        ? Math.min(100, Math.round((epProg.position_sec / epProg.duration_sec) * 100))
                        : 0;
                    return (
                      <div
                        key={`${ep.season_id}-${ep.episode_id}`}
                        className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEpisode(eNum);
                              handlePlay(season, eNum);
                            }}
                            className="flex-1 flex items-center gap-3 text-left cursor-pointer min-w-0"
                          >
                            <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-white shrink-0">
                              <Play className="w-4 h-4 fill-current ml-0.5" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm font-bold text-white truncate">
                                  {ep.title}
                                </span>
                                {pct >= 90 && (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-400 truncate">
                                Сезон {season} · {translator?.name || "Озвучка"}
                                {epProg && pct > 0 && pct < 90
                                  ? ` · ${fmtTime(epProg.position_sec)}`
                                  : ""}
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => openDownloadSheet(season, eNum)}
                            aria-label="Завантажити серію"
                            className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center text-zinc-200 cursor-pointer shrink-0"
                          >
                            {dl?.status === "completed" ? (
                              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                            ) : dl && dl.status === "downloading" ? (
                              <span className="text-[10px] font-bold text-rose-400">
                                {Math.round(dl.progress)}%
                              </span>
                            ) : (
                              <Download className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                        {pct > 0 && (
                          <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                            <div className="h-full bg-rose-500" style={{ width: `${pct}%` }} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Franchise chronology */}
            {details.franchise && details.franchise.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <h2 className="text-sm font-black text-white">Хронологія</h2>
                <div className="space-y-1.5">
                  {details.franchise.map((part) => (
                    <button
                      key={part.url}
                      type="button"
                      disabled={part.is_current}
                      onClick={() =>
                        onSelectMedia?.({
                          id: part.url,
                          url: part.url,
                          title: part.title,
                          poster: details.poster,
                          entity_type: "film",
                          series_info: null,
                          misc_info: part.year || "",
                          rating: null,
                        })
                      }
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-left flex items-center justify-between text-xs cursor-pointer ${
                        part.is_current
                          ? "bg-rose-600/15 border-rose-500/40 text-white"
                          : "bg-[var(--bg-card)] border-[var(--border-subtle)] text-zinc-200"
                      }`}
                    >
                      <span className="font-semibold truncate">
                        {part.order ? `${part.order}. ` : ""}
                        {part.title}
                      </span>
                      {part.year && <span className="text-zinc-400 font-mono">{part.year}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Related titles sentinel & list */}
            <div ref={relatedSentinelRef} className="h-1" />
            {related.length > 0 && onSelectMedia && (
              <div className="space-y-2.5 pt-2">
                <h2 className="text-sm font-black text-white">Схожі</h2>
                <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                  {related.slice(0, 12).map((card) => (
                    <MobilePosterCard
                      key={card.id || card.url}
                      card={card}
                      onSelect={onSelectMedia}
                      className="w-[120px] shrink-0"
                    />
                  ))}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* Bookmark Category Sheet */}
      {bmSheetOpen && details && onSetBookmark && (
        <div
          onClick={() => setBmSheetOpen(false)}
          className="fixed inset-0 z-[60] bg-black/70 flex items-end md:items-center justify-center touch-none overscroll-none"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-sm rounded-t-3xl md:rounded-3xl bg-[var(--bg-elevated)] border-t md:border border-white/15 p-5 space-y-2 safe-bottom animate-sheet-up"
          >
            <div className="flex items-center justify-between pb-2">
              <h3 className="text-base font-black text-white">Категорія закладок</h3>
              <button
                type="button"
                onClick={() => setBmSheetOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {BOOKMARK_CATS.map((cat) => {
              const active = bookmarkCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    onSetBookmark(details, cat.id);
                    setBmSheetOpen(false);
                  }}
                  className={`w-full px-4 py-3 rounded-xl border flex items-center justify-between text-xs font-bold cursor-pointer ${
                    active
                      ? "bg-rose-600/20 border-rose-500 text-white"
                      : "bg-white/[0.04] border-white/10 text-zinc-200"
                  }`}
                >
                  <span>{cat.label}</span>
                  {active && <Check className="w-4 h-4 text-rose-400" />}
                </button>
              );
            })}
            {isBookmarked && (
              <button
                type="button"
                onClick={() => {
                  onSetBookmark(details, null);
                  setBmSheetOpen(false);
                }}
                className="w-full px-4 py-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-xs font-bold text-rose-300 cursor-pointer"
              >
                Прибрати із закладок
              </button>
            )}
          </div>
        </div>
      )}

      {/* Download Bottom Sheet */}
      {dlSheetOpen && (
        <div
          onClick={() => setDlSheetOpen(false)}
          className="fixed inset-0 z-[60] bg-black/70 flex items-end md:items-center justify-center touch-none overscroll-none"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-md rounded-t-3xl md:rounded-3xl bg-[var(--bg-elevated)] border-t md:border border-white/15 p-5 space-y-4 safe-bottom animate-sheet-up"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-black text-white">Завантажити для офлайну</h3>
                <p className="text-xs text-zinc-400">
                  {details?.title}
                  {isSeries && dlEpisode.episode ? ` · S${dlEpisode.season}E${dlEpisode.episode}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDlSheetOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {dlLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-sm text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-rose-500" />
                Отримання якостей...
              </div>
            ) : dlStreams.length === 0 ? (
              <div className="py-4 text-sm text-amber-300 text-center">
                Не вдалося знайти потік для завантаження.
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Якість відео
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {dlStreams.map((q) => {
                      const active = dlSelected?.label === q.label;
                      return (
                        <button
                          key={q.label}
                          type="button"
                          onClick={() => setDlSelected(q)}
                          className={`py-2.5 px-2 rounded-xl border text-xs font-bold cursor-pointer ${
                            active
                              ? "bg-rose-600/20 border-rose-500 text-white"
                              : "bg-black/40 border-white/10 text-zinc-300"
                          }`}
                        >
                          {q.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const next = !wifiOnly;
                    setWifiOnly(next);
                    setWifiOnlyDownloads(next);
                    mobilePlatform.downloads.setWifiOnly(next);
                  }}
                  className="w-full p-3 rounded-xl bg-white/[0.04] border border-white/10 flex items-center justify-between text-xs font-semibold text-zinc-200 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-rose-400" />
                    Завантажувати лише по Wi-Fi
                  </span>
                  <span
                    className={`w-9 h-5 rounded-full p-0.5 flex items-center ${
                      wifiOnly ? "bg-rose-500 justify-end" : "bg-zinc-700 justify-start"
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={confirmDownload}
                  className="w-full h-12 rounded-2xl bg-rose-600 text-white font-bold text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Завантажити {dlSelected?.label}</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
