import React, { useState } from "react";
import { Play, Star, Loader2, ArrowDownCircle, Clock, Pause } from "lucide-react";
import type { MediaCard as MediaCardType } from "../types";
import { cn } from "../lib/utils";
import { playHoverSound } from "../services/sound";
import { useMediaDownload, openDownloadsTab } from "../services/downloadsStore";
import { ukrainizeMiscInfo, ukrainizeSeriesInfo } from "../utils/ukrainize";

interface MediaCardProps {
  card: MediaCardType;
  onSelect: (card: MediaCardType) => void;
  onPlayDirect?: (card: MediaCardType) => void;
  onOpenDownloads?: () => void;
  newEpisodeLabel?: string | null;
  className?: string;
}

export const MediaCard: React.FC<MediaCardProps> = React.memo(({
  card,
  onSelect,
  onPlayDirect,
  onOpenDownloads,
  newEpisodeLabel,
  className,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const downloadInfo = useMediaDownload(card.id);

  const handlePlayClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isLoading) return;
    if (onPlayDirect) {
      setIsLoading(true);
      try {
        await onPlayDirect(card);
      } finally {
        setTimeout(() => setIsLoading(false), 5000);
      }
    } else {
      onSelect(card);
    }
  };

  const handleDownloadClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onOpenDownloads) {
      onOpenDownloads();
    } else {
      openDownloadsTab();
    }
  };

  const entityType = card.entity_type?.toLowerCase() || "";
  let typeLabel = "Фільм";
  let typeBadgeClass = "bg-indigo-600 text-white";

  if (entityType.includes("anime") || entityType.includes("аніме")) {
    typeLabel = "Аніме";
    typeBadgeClass = "bg-purple-600 text-white";
  } else if (entityType.includes("cartoon") || entityType.includes("мульт")) {
    typeLabel = "Мультфільм";
    typeBadgeClass = "bg-emerald-600 text-white";
  } else if (entityType.includes("series") || entityType.includes("серіал") || card.series_info) {
    typeLabel = "Серіал";
    typeBadgeClass = "bg-rose-600 text-white";
  }

  return (
    <div
      onClick={() => onSelect(card)}
      onMouseEnter={playHoverSound}
      className={cn(
        "group relative flex flex-col cursor-pointer select-none focus:outline-none [contain:layout_style]",
        className
      )}
    >
      {/* Poster 2:3 container — flat single-layer composite on idle without hover scale promotion */}
      <div
        className={cn(
          "relative aspect-[2/3] w-full overflow-hidden rounded-2xl bg-zinc-900 border transition-colors duration-150",
          card.is_current_part
            ? "border-rose-500 ring-2 ring-rose-500/40"
            : "border-white/10 group-hover:border-rose-500/70"
        )}
      >
        {card.poster ? (
          <img
            src={card.poster}
            alt={card.title}
            draggable={false}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover pointer-events-none select-none"
            onError={(e) => {
              e.currentTarget.onerror = null;
              (e.currentTarget as HTMLImageElement).src =
                "data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%22200%22%20height%3D%22300%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20fill%3D%22%2318181b%22%20width%3D%22200%22%20height%3D%22300%22%2F%3E%3Ctext%20fill%3D%22%2371717a%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%3EUDX%3C%2Ftext%3E%3C%2Fsvg%3E";
            }}
          />
        ) : (
          <div className="h-full w-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-b from-zinc-800/80 to-zinc-950 select-none">
            <span className="text-xs font-semibold text-zinc-400 line-clamp-3">
              {card.title}
            </span>
          </div>
        )}

        {/* Top Badges Row: Chronology Order + Year OR Entity Type + Series Info */}
        <div className="absolute top-2.5 left-2.5 right-2.5 z-10 pointer-events-none flex items-start justify-between gap-1.5">
          {card.chronology_order !== undefined ? (
            <>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-md text-[11px] font-extrabold tracking-wide shadow-sm shrink-0",
                  card.is_current_part
                    ? "bg-rose-600 text-white"
                    : "bg-zinc-950/90 text-white border border-white/15"
                )}
              >
                #{card.chronology_order}
              </span>
              {card.chronology_year && (
                <span className="bg-zinc-950/90 px-2 py-0.5 rounded-md text-[11px] font-semibold text-zinc-200 border border-white/10 shrink-0 shadow-sm">
                  {card.chronology_year}
                </span>
              )}
            </>
          ) : (
            <>
              <span
                className={cn(
                  "px-2 py-0.5 rounded-md text-[11px] font-bold tracking-wide uppercase shadow-sm shrink-0",
                  typeBadgeClass
                )}
              >
                {typeLabel}
              </span>
              {card.series_info && (
                <span className="bg-zinc-950/90 px-2 py-0.5 rounded-md text-[11px] font-semibold text-zinc-200 border border-white/10 truncate min-w-0 shadow-sm">
                  {ukrainizeSeriesInfo(card.series_info)}
                </span>
              )}
            </>
          )}
        </div>

        {/* Center Hover Action */}
        <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-10 pointer-events-none">
          <button
            onClick={handlePlayClick}
            className="w-12 h-12 rounded-full bg-rose-600 text-white flex items-center justify-center pointer-events-auto hover:bg-rose-500 active:scale-95 cursor-pointer shadow-lg shadow-rose-950/60"
            title="Дивитися зараз"
          >
            {isLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>
        </div>

        {/* Bottom-Left Badge: New Episode */}
        {newEpisodeLabel && (
          <div
            className={cn(
              "absolute left-2.5 z-10 pointer-events-none inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600/95 text-white text-[10px] font-bold border border-emerald-300/40 shadow-sm",
              downloadInfo ? "bottom-11" : "bottom-2.5"
            )}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            Нова · {newEpisodeLabel}
          </div>
        )}

        {/* Bottom-Left Badge: Active Download State */}
        {downloadInfo && (
          <div
            onClick={handleDownloadClick}
            className="absolute bottom-2.5 left-2.5 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-950/95 hover:bg-rose-950/95 text-rose-400 hover:text-rose-300 border border-rose-500/40 hover:border-rose-400 transition-all cursor-pointer shadow-xl backdrop-blur-md group/badge"
            title="Завантажується. Натисніть, щоб відкрити список завантажень"
          >
            {downloadInfo.status === "downloading" ? (
              <>
                <ArrowDownCircle className="w-3.5 h-3.5 text-rose-500 group-hover/badge:rotate-12 transition-transform shrink-0" />
                <span className="text-[11px] font-bold tracking-tight">
                  {downloadInfo.progress}%
                </span>
                {downloadInfo.activeCount > 1 && (
                  <span className="text-[10px] text-zinc-400 font-medium">
                    ({downloadInfo.activeCount})
                  </span>
                )}
              </>
            ) : downloadInfo.status === "queued" ? (
              <>
                <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-[11px] font-bold text-amber-400">В черзі</span>
                {downloadInfo.activeCount > 1 && (
                  <span className="text-[10px] text-zinc-400 font-medium">
                    ({downloadInfo.activeCount})
                  </span>
                )}
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="text-[11px] font-bold text-zinc-300">Пауза</span>
              </>
            )}
          </div>
        )}

        {/* Bottom Progress Bar for Active Download */}
        {downloadInfo && downloadInfo.status === "downloading" && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-black/70 overflow-hidden z-20">
            <div
              className="h-full bg-rose-500 transition-all duration-300 shadow-[0_0_8px_rgba(244,63,94,0.9)]"
              style={{ width: `${Math.max(4, downloadInfo.progress)}%` }}
            />
          </div>
        )}

        {/* Bottom-Right Badge: Rating */}
        {card.rating && (
          <div className="absolute bottom-2.5 right-2.5 z-10 pointer-events-none">
            <div className="flex items-center gap-1 bg-zinc-950/90 px-2 py-0.5 rounded-lg text-xs font-bold text-amber-400 border border-white/10 shadow-sm">
              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
              <span>{card.rating}</span>
            </div>
          </div>
        )}
      </div>

      {/* Metadata Below Poster */}
      <div className="mt-2.5 px-0.5 flex flex-col space-y-0.5">
        <h3 className="font-semibold text-sm text-zinc-100 leading-snug line-clamp-1 group-hover:text-rose-400">
          {card.title}
        </h3>
        <p className="text-xs text-zinc-400 line-clamp-1">
          {ukrainizeMiscInfo(card.misc_info) || "\u00A0"}
        </p>
      </div>
    </div>
  );
});
