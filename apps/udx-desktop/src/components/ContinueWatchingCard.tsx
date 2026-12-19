import React, { useState } from "react";
import { Play, X, Loader2, ArrowDownCircle, Clock, Pause } from "lucide-react";
import type { WatchProgress, MediaCard } from "../types";
import { playHoverSound } from "../services/sound";
import { useMediaDownload, openDownloadsTab } from "../services/downloadsStore";

interface ContinueWatchingCardProps {
  item: WatchProgress;
  onResume: (item: WatchProgress) => void;
  onRemove: (mediaId: string) => void;
  onOpenDetails?: (card: MediaCard) => void;
  onOpenDownloads?: () => void;
  newEpisodeLabel?: string | null;
}

function formatDuration(sec: number): string {
  if (!sec || isNaN(sec) || sec <= 0) return "0:00";
  const s = Math.floor(sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export const ContinueWatchingCard: React.FC<ContinueWatchingCardProps> = React.memo(({
  item,
  onResume,
  onRemove,
  onOpenDetails,
  onOpenDownloads,
  newEpisodeLabel,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const downloadInfo = useMediaDownload(item.media_id);

  const handleResumeClick = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (isLoading) return;
    setIsLoading(true);
    try {
      await onResume(item);
    } finally {
      setTimeout(() => setIsLoading(false), 5000);
    }
  };

  const progressPercent =
    item.duration_sec > 0
      ? Math.min(100, Math.max(0, (item.position_sec / item.duration_sec) * 100))
      : 0;

  const episodeBadge =
    item.season !== null && item.episode !== null
      ? `S${String(item.season).padStart(2, "0")}E${String(item.episode).padStart(2, "0")}`
      : "Фільм";

  return (
    <div
      onMouseEnter={playHoverSound}
      className="group relative flex-shrink-0 w-40 sm:w-44 md:w-48 cursor-pointer select-none [contain:layout_style]"
    >
      <div
        onClick={handleResumeClick}
        className="relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-zinc-900 border border-white/10 shadow-md transition-transform duration-200 ease-out group-hover:scale-[1.025] group-hover:border-rose-500/50"
      >
        <img
          src={
            item.poster_url?.trim() ||
            "data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%22200%22%20height%3D%22300%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20fill%3D%22%2318181b%22%20width%3D%22200%22%20height%3D%22300%22%2F%3E%3Ctext%20fill%3D%22%2371717a%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%3EUDX%3C%2Ftext%3E%3C%2Fsvg%3E"
          }
          alt={item.title}
          draggable={false}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover pointer-events-none select-none"
          onError={(e) => {
            e.currentTarget.onerror = null;
            (e.currentTarget as HTMLImageElement).src =
              "data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%22200%22%20height%3D%22300%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20fill%3D%22%2318181b%22%20width%3D%22200%22%20height%3D%22300%22%2F%3E%3Ctext%20fill%3D%22%2371717a%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%3EUDX%3C%2Ftext%3E%3C%2Fsvg%3E";
          }}
        />

        {/* Gradient shadow */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/40 pointer-events-none" />

        {/* Top Badges */}
        <div className="absolute top-2.5 left-2.5 z-10 pointer-events-none flex flex-wrap items-center gap-1.5 max-w-[calc(100%-2.75rem)]">
          <span className="bg-rose-600/95 text-white font-bold text-xs px-2 py-0.5 rounded-md border border-rose-400/30 shadow-sm">
            {episodeBadge}
          </span>
          {newEpisodeLabel && (
            <span className="inline-flex items-center gap-1 bg-emerald-600/95 text-white font-bold text-[10px] px-1.5 py-0.5 rounded-md border border-emerald-300/40 shadow-sm">
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              Нова · {newEpisodeLabel}
            </span>
          )}
        </div>

        {/* Active Download Badge if downloading */}
        {downloadInfo && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenDownloads) onOpenDownloads();
              else openDownloadsTab();
            }}
            className="absolute top-9 left-2.5 z-20 flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-950/95 hover:bg-rose-950/95 text-rose-400 hover:text-rose-300 border border-rose-500/40 hover:border-rose-400 transition-all cursor-pointer shadow-lg backdrop-blur-md group/badge"
            title="Завантажується. Натисніть, щоб відкрити список завантажень"
          >
            {downloadInfo.status === "downloading" ? (
              <>
                <ArrowDownCircle className="w-3 h-3 text-rose-500 shrink-0" />
                <span className="text-[10px] font-bold tracking-tight">
                  {downloadInfo.progress}%
                </span>
              </>
            ) : downloadInfo.status === "queued" ? (
              <>
                <Clock className="w-3 h-3 text-amber-400 shrink-0" />
                <span className="text-[10px] font-bold text-amber-400">В черзі</span>
              </>
            ) : (
              <>
                <Pause className="w-3 h-3 text-zinc-400 shrink-0" />
                <span className="text-[10px] font-bold text-zinc-300">Пауза</span>
              </>
            )}
          </div>
        )}

        {/* Remove Button */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove(item.media_id);
          }}
          title="Видалити з продовження перегляду"
          className="absolute top-2 right-2 z-20 w-7 h-7 rounded-full bg-zinc-950/90 hover:bg-rose-600 text-zinc-300 hover:text-white flex items-center justify-center border border-white/10 transition-opacity duration-150 opacity-0 group-hover:opacity-100 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>

        {/* Center Resume Play Button on Hover */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-200 z-10 pointer-events-none">
          <div
            onClick={handleResumeClick}
            className="w-12 h-12 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg pointer-events-auto hover:bg-rose-500 hover:scale-110 active:scale-95 transition-transform duration-150 cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </div>
        </div>

        {/* Bottom Time & Translator */}
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-col gap-0.5 z-10 pointer-events-none">
          {item.translator_name && (
            <span className="truncate text-zinc-300 text-[11px] font-medium drop-shadow-sm">
              {item.translator_name}
            </span>
          )}
          <div className="flex items-center gap-1.5 text-[11px] font-mono font-medium drop-shadow-sm">
            <span className="text-white font-semibold">{formatDuration(item.position_sec)}</span>
            <span className="text-zinc-400">/</span>
            <span className="text-zinc-400">{formatDuration(item.duration_sec)}</span>
          </div>
        </div>

        {/* Progress Bar at the bottom edge */}
        <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-zinc-950/80 overflow-hidden pointer-events-none z-10">
          <div
            className="h-full bg-gradient-to-r from-rose-600 via-rose-500 to-amber-400 transition-all duration-200"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {/* Title */}
      <div
        onClick={(e) => {
          e.stopPropagation();
          if (onOpenDetails) {
            onOpenDetails({
              id: item.media_id,
              url: item.media_url,
              title: item.title,
              poster: item.poster_url,
              entity_type: item.media_type || (item.season !== null ? "Серіал" : "Фільм"),
              series_info: item.season !== null && item.episode !== null ? `S${item.season}E${item.episode}` : null,
              misc_info: item.translator_name || "",
              rating: null,
            });
          }
        }}
        title={`Відкрити «${item.title}»`}
        className="mt-2 px-1 cursor-pointer group/title"
      >
        <h4 className="text-sm font-semibold text-zinc-100 truncate group-hover/title:text-rose-400 group-hover:text-rose-400 transition-colors duration-150">
          {item.title}
        </h4>
      </div>
    </div>
  );
});
