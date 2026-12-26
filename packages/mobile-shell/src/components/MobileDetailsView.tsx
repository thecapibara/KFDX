import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Mic,
  Play,
  Star,
  Wifi,
  X,
} from "lucide-react";
import {
  getBackdrop,
  type EpisodeTab,
  type MediaCard,
  type MediaDetails,
  type StreamData,
  type StreamQuality,
  type Translator,
} from "@kfdx/tv-core";
import { enqueueDownload, useOfflineDownloads } from "../services/downloads";
import { getWifiOnlyDownloads, setWifiOnlyDownloads } from "../services/theme";
import { mobilePlatform } from "../platform/bridge";

interface MobileDetailsViewProps {
  media: MediaCard;
  initialBackdrop?: string | null;
  loadDetails: (card: MediaCard) => Promise<MediaDetails>;
  loadStream: (
    mediaId: string,
    url: string,
    isSeries: boolean,
    translatorId?: string,
    season?: number,
    episode?: number
  ) => Promise<StreamData>;
  isBookmarked: boolean;
  onToggleBookmark: (details: MediaDetails) => void;
  onClose: () => void;
  onPlay: (
    details: MediaDetails,
    streams: StreamData,
    translator?: Translator,
    season?: number,
    episode?: number
  ) => void;
}

export const MobileDetailsView: React.FC<MobileDetailsViewProps> = ({
  media,
  initialBackdrop = null,
  loadDetails,
  loadStream,
  isBookmarked,
  onToggleBookmark,
  onClose,
  onPlay,
}) => {
  const [details, setDetails] = useState<MediaDetails | null>(null);
  const [backdropUrl, setBackdropUrl] = useState<string | null>(initialBackdrop);
  const [descExpanded, setDescExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [translator, setTranslator] = useState<Translator | undefined>();
  const [season, setSeason] = useState(1);
  const [episode, setEpisode] = useState(1);
  const [playingNow, setPlayingNow] = useState(false);

  // Download Bottom Sheet
  const [dlSheetOpen, setDlSheetOpen] = useState(false);
  const [dlEpisode, setDlEpisode] = useState<{ season?: number; episode?: number }>({});
  const [dlStreams, setDlStreams] = useState<StreamQuality[]>([]);
  const [dlSelected, setDlSelected] = useState<StreamQuality | null>(null);
  const [dlLoading, setDlLoading] = useState(false);
  const [wifiOnly, setWifiOnly] = useState(getWifiOnlyDownloads);

  const downloads = useOfflineDownloads();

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
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadDetails(media)
      .then((d) => {
        if (cancelled) return;
        setDetails(d);
        const activeTr = d.translators.find((t) => t.is_active) || d.translators[0];
        setTranslator(activeTr);
        if (d.seasons.length > 0) {
          const sNum = parseInt(d.seasons[0].id, 10) || 1;
          setSeason(sNum);
        }
        if (d.episodes.length > 0) {
          const eNum = parseInt(d.episodes[0].episode_id, 10) || 1;
          setEpisode(eNum);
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
  }, [media, loadDetails]);

  useEffect(() => {
    setDescExpanded(false);
    setBackdropUrl(initialBackdrop);
  }, [media, initialBackdrop]);

  useEffect(() => {
    if (backdropUrl) return;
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
    const year =
      details?.year || media.misc_info?.match(/\b(19\d\d|20\d\d)\b/)?.[0];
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
  }, [media, details, backdropUrl]);

  useEffect(() => {
    return mobilePlatform.onBack(() => {
      if (dlSheetOpen) setDlSheetOpen(false);
      else onClose();
    });
  }, [dlSheetOpen, onClose]);

  const isSeries = Boolean(
    details && (details.seasons.length > 0 || details.episodes.length > 0)
  );
  const seasonEpisodes: EpisodeTab[] = details
    ? details.episodes.filter((ep) => String(ep.season_id) === String(season))
    : [];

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
      onPlay(details, data, translator, isSeries ? s : undefined, isSeries ? e : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Потік недоступний");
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
      const preferred =
        data.qualities.find((q) => q.label.includes("720")) || data.qualities[0] || null;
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

  const hasStreams = Boolean(
    details && (details.translators.length > 0 || details.initial_streams)
  );

  return (
    <div className="fixed inset-0 z-50 bg-[var(--bg-base)] overflow-y-auto overscroll-contain no-scrollbar safe-bottom">
      {/* Backdrop */}
      <div className="relative w-full h-[270px] sm:h-[310px] overflow-hidden bg-zinc-950">
        <img
          src={backdropUrl || details?.high_res_poster || details?.poster || media.poster}
          alt={details?.title || media.title}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-[center_20%]"
        />
        <div className="absolute inset-0 bg-black/15 pointer-events-none" />
        <div className="absolute top-0 inset-x-0 h-24 bg-gradient-to-b from-[var(--bg-base)]/90 via-[var(--bg-base)]/35 to-transparent pointer-events-none" />
        <div className="absolute bottom-0 inset-x-0 h-40 bg-gradient-to-t from-[var(--bg-base)] via-[var(--bg-base)]/75 to-transparent pointer-events-none" />
        <div className="absolute top-0 inset-x-0 p-4 flex items-center justify-between safe-top">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full bg-black/55 border border-white/15 flex items-center justify-center text-white cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          {details && (
            <button
              type="button"
              onClick={() => onToggleBookmark(details)}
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

      {/* Content */}
      <div className="px-4 md:px-8 -mt-12 relative z-10 space-y-4 pb-10 max-w-3xl">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold uppercase">
            {isSeries ? "Серіал" : "Фільм"}
          </span>
          {(details?.imdb_rating || media.rating) && (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/35 text-amber-300 text-[10px] font-bold">
              <Star className="w-3 h-3 fill-amber-300" />
              {details?.imdb_rating || media.rating}
            </span>
          )}
          {media.misc_info && (
            <span className="text-[11px] text-zinc-300">{media.misc_info}</span>
          )}
        </div>

        <h1 className="text-2xl sm:text-3xl font-black text-white leading-tight">
          {details?.title || media.title}
        </h1>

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
                    <span>{isSeries ? `Дивитися S${season}E${episode}` : "Дивитися"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openDownloadSheet(isSeries ? season : undefined, isSeries ? episode : undefined)}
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
            {details.translators.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
                  <Mic className="w-3.5 h-3.5 text-rose-400" />
                  Озвучка
                </div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {details.translators.map((tr) => {
                    const active = translator?.id === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => setTranslator(tr)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border cursor-pointer ${
                          active
                            ? "bg-rose-600/20 border-rose-500 text-white"
                            : "bg-[var(--bg-card)] border-[var(--border-subtle)] text-zinc-300"
                        }`}
                      >
                        {tr.name}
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

            {/* Seasons & Episodes */}
            {isSeries && (
              <div className="space-y-3 pt-1">
                {details.seasons.length > 0 && (
                  <div className="flex gap-2 overflow-x-auto no-scrollbar">
                    {details.seasons.map((s) => {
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
                )}

                <div className="space-y-2">
                  {seasonEpisodes.map((ep) => {
                    const eNum = parseInt(ep.episode_id, 10) || 1;
                    const dl = downloads.find(
                      (d) =>
                        d.mediaId === details.id &&
                        d.season === season &&
                        d.episode === eNum
                    );
                    return (
                      <div
                        key={`${ep.season_id}-${ep.episode_id}`}
                        className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)]"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setEpisode(eNum);
                            handlePlay(season, eNum);
                          }}
                          className="flex-1 flex items-center gap-3 text-left cursor-pointer"
                        >
                          <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-white shrink-0">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </div>
                          <div>
                            <div className="text-sm font-bold text-white">{ep.title}</div>
                            <div className="text-[11px] text-zinc-400">
                              Сезон {season} · {translator?.name || "Озвучка"}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => openDownloadSheet(season, eNum)}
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
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>

      {/* Download Bottom Sheet */}
      {dlSheetOpen && (
        <div
          onClick={() => setDlSheetOpen(false)}
          className="fixed inset-0 z-[60] bg-black/70 flex items-end md:items-center justify-center"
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
