import React from "react";
import { Star } from "lucide-react";
import type { MediaCard, WatchProgress } from "@kfdx/tv-core";
import { getMobileShellConfig } from "../config";

function placeholderSvg(): string {
  const b = encodeURIComponent(getMobileShellConfig().brandShort);
  return `data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%22200%22%20height%3D%22300%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20fill%3D%22%2318181b%22%20width%3D%22200%22%20height%3D%22300%22%2F%3E%3Ctext%20fill%3D%22%2371717a%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%3E${b}%3C%2Ftext%3E%3C%2Fsvg%3E`;
}

function formatSec(sec: number): string {
  if (!sec || Number.isNaN(sec) || sec <= 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

export const MobilePosterCard: React.FC<{
  card: MediaCard;
  onSelect: (card: MediaCard) => void;
  className?: string;
}> = React.memo(({ card, onSelect, className = "" }) => {
  const et = card.entity_type?.toLowerCase() || "";
  let badge = "Фільм";
  let badgeCls = "bg-indigo-600/90 text-white";
  if (et.includes("series") || et.includes("серіал") || card.series_info) {
    badge = "Серіал";
    badgeCls = "bg-rose-600/90 text-white";
  } else if (et.includes("anime") || et.includes("аніме")) {
    badge = "Аніме";
    badgeCls = "bg-purple-600/90 text-white";
  } else if (et.includes("cartoon") || et.includes("мульт")) {
    badge = "Мульт";
    badgeCls = "bg-emerald-600/90 text-white";
  }

  return (
    <button
      type="button"
      onClick={() => onSelect(card)}
      className={`min-w-0 text-left flex flex-col gap-1.5 active:scale-[0.97] transition-transform cursor-pointer ${className}`}
    >
      <div className="relative w-full h-0 pb-[150%] rounded-2xl overflow-hidden bg-zinc-900 border border-white/10">
        <img
          src={card.poster || placeholderSvg()}
          alt={card.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = placeholderSvg();
          }}
        />
        <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-1 pointer-events-none">
          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase ${badgeCls}`}>
            {badge}
          </span>
          {card.rating && (
            <span className="flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-black/70 text-[10px] font-bold text-amber-400">
              <Star className="w-2.5 h-2.5 fill-amber-400" />
              {card.rating}
            </span>
          )}
        </div>
      </div>
      <div className="px-0.5 min-w-0">
        <div className="text-[13px] font-semibold text-zinc-100 leading-tight line-clamp-2">
          {card.title}
        </div>
        {(card.series_info || card.misc_info) && (
          <div className="text-[11px] text-zinc-400 truncate mt-0.5">
            {card.series_info || card.misc_info}
          </div>
        )}
      </div>
    </button>
  );
});

export const MobileContinueCard: React.FC<{
  item: WatchProgress;
  onResume: (item: WatchProgress) => void;
  className?: string;
}> = React.memo(({ item, onResume, className = "" }) => {
  const pct =
    item.duration_sec > 0
      ? Math.min(100, Math.max(0, (item.position_sec / item.duration_sec) * 100))
      : 0;
  const ep =
    item.season !== null && item.episode !== null
      ? `S${String(item.season).padStart(2, "0")}E${String(item.episode).padStart(2, "0")}`
      : "Фільм";

  return (
    <button
      type="button"
      onClick={() => onResume(item)}
      className={`min-w-0 text-left flex flex-col gap-1.5 active:scale-[0.97] transition-transform cursor-pointer ${className}`}
    >
      <div className="relative w-full h-0 pb-[150%] rounded-2xl overflow-hidden bg-zinc-900 border border-white/10">
        <img
          src={item.poster_url || placeholderSvg()}
          alt={item.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
          onError={(e) => {
            e.currentTarget.onerror = null;
            e.currentTarget.src = placeholderSvg();
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-transparent to-black/30 pointer-events-none" />
        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded-md bg-rose-600/95 text-[10px] font-bold text-white">
          {ep}
        </span>
        <div className="absolute bottom-2.5 left-2 right-2 pointer-events-none">
          {item.translator_name && (
            <div className="text-[10px] text-zinc-300 truncate">{item.translator_name}</div>
          )}
          <div className="text-[10px] font-mono text-zinc-400">
            <span className="text-white font-semibold">{formatSec(item.position_sec)}</span> /{" "}
            {formatSec(item.duration_sec)}
          </div>
        </div>
        <div className="absolute bottom-0 inset-x-0 h-1 bg-black/70">
          <div
            className="h-full bg-gradient-to-r from-rose-600 via-rose-500 to-amber-400"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
      <div className="text-[13px] font-semibold text-zinc-100 truncate px-0.5">
        {item.title}
      </div>
    </button>
  );
});
