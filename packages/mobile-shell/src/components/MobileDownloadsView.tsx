import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HardDrive,
  Pause,
  Play,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { mobilePlatform, type MobileDownloadRecord } from "../platform/bridge";
import {
  formatBytes,
  pauseDownload,
  removeDownload,
  resumeDownload,
} from "../services/downloads";
import { getMobileShellConfig } from "../config";

interface MobileDownloadsViewProps {
  items: MobileDownloadRecord[];
  onPlayOffline: (item: MobileDownloadRecord) => void;
}

const FALLBACK_POSTER = (brand: string) =>
  `data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%2280%22%20height%3D%22120%22%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20fill%3D%22%2318181b%22%20width%3D%2280%22%20height%3D%22120%22%2F%3E%3Ctext%20fill%3D%22%2371717a%22%20font-size%3D%2212%22%20x%3D%2250%25%22%20y%3D%2250%25%22%20text-anchor%3D%22middle%22%3E${encodeURIComponent(brand)}%3C%2Ftext%3E%3C%2Fsvg%3E`;

export const MobileDownloadsView: React.FC<MobileDownloadsViewProps> = ({
  items,
  onPlayOffline,
}) => {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const fallbackImg = useMemo(
    () => FALLBACK_POSTER(getMobileShellConfig().brandShort || "KFDX"),
    []
  );

  const storage = useMemo(() => {
    void items.length;
    return mobilePlatform.downloads.getStorageInfo();
  }, [items]);

  const active = items.filter((i) => i.status !== "completed");
  const completed = items.filter((i) => i.status === "completed");

  const { groupedSeries, standaloneMovies } = useMemo(() => {
    const byMedia = new Map<string, MobileDownloadRecord[]>();
    const movies: MobileDownloadRecord[] = [];
    for (const item of completed) {
      if (item.season && item.episode) {
        const list = byMedia.get(item.mediaId) || [];
        list.push(item);
        byMedia.set(item.mediaId, list);
      } else {
        movies.push(item);
      }
    }
    const groups = Array.from(byMedia.entries()).map(([mediaId, eps]) => ({
      mediaId,
      title: eps[0].title,
      posterUrl: eps[0].posterUrl,
      episodes: eps.sort((a, b) => (a.season || 0) - (b.season || 0) || (a.episode || 0) - (b.episode || 0)),
      totalBytes: eps.reduce((sum, e) => sum + (e.totalBytes || e.bytesDownloaded || 0), 0),
    }));
    return { groupedSeries: groups, standaloneMovies: movies };
  }, [completed]);

  const totalCap = storage.usedBytes + storage.freeBytes;
  const usedPct = totalCap > 0 ? Math.min(100, Math.round((storage.usedBytes / totalCap) * 100)) : 0;

  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const handleDeleteClick = (id: string) => {
    if (confirmDeleteId === id) {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      removeDownload(id);
      setConfirmDeleteId(null);
    } else {
      setConfirmDeleteId(id);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmDeleteId((cur) => (cur === id ? null : cur));
        confirmTimerRef.current = null;
      }, 3000);
    }
  };

  return (
    <div className="px-4 md:px-7 pt-3 pb-24 md:pb-10 space-y-5 safe-top">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-black tracking-tight text-white">Завантаження</h1>
        <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[11px] font-bold text-emerald-300 whitespace-nowrap">
          ● Офлайн готовий
        </span>
      </div>

      {/* Storage bar */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] space-y-2.5">
        <div className="flex items-center justify-between text-xs font-semibold">
          <span className="flex items-center gap-1.5 text-zinc-200">
            <HardDrive className="w-4 h-4 text-rose-400" />
            Зайнято: {formatBytes(storage.usedBytes)}
          </span>
          <span className="text-zinc-400">
            Вільно: {storage.freeBytes > 0 ? formatBytes(storage.freeBytes) : "—"}
          </span>
        </div>
        <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full bg-rose-500 rounded-full" style={{ width: `${usedPct}%` }} />
        </div>
        <p className="text-[11px] text-zinc-400">
          Зберігається у внутрішній пам&apos;яті (HLS/MP4 через Media3 DownloadService). Працює без інтернету й світла.
        </p>
      </div>

      {/* Active Queue */}
      {active.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
            Черга ({active.length})
          </h2>
          {active.map((item) => {
            const ep = item.season && item.episode ? ` · S${item.season}E${item.episode}` : "";
            const isFailed = item.status === "failed";
            const isPaused = item.status === "paused";
            const isQueued = item.status === "queued";
            const sizeLabel =
              item.totalBytes > 0
                ? `${formatBytes(item.bytesDownloaded)} / ${formatBytes(item.totalBytes)}`
                : item.bytesDownloaded > 0
                  ? formatBytes(item.bytesDownloaded)
                  : isQueued
                    ? (item as { waitingWifi?: boolean }).waitingWifi
                      ? "Очікує Wi-Fi"
                      : "У черзі"
                    : "Підготовка...";

            return (
              <div
                key={item.id}
                className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center gap-3"
              >
                <img
                  src={item.posterUrl || fallbackImg}
                  alt={item.title}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = fallbackImg;
                  }}
                  className="w-12 h-[72px] rounded-xl object-cover bg-zinc-900 shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="text-sm font-bold text-white truncate">
                    {item.title}
                    {ep}
                  </div>
                  <div className="text-[11px] text-zinc-400 flex items-center gap-1.5 truncate">
                    <span>{item.quality}</span>
                    <span>·</span>
                    <span>{sizeLabel}</span>
                    {!isFailed && <span>· {Math.round(item.progress)}%</span>}
                  </div>
                  {isFailed && (
                    <div className="flex items-center gap-1 text-[11px] text-rose-400 truncate">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{item.error || "Помилка завантаження"}</span>
                    </div>
                  )}
                  <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isFailed ? "bg-rose-700" : "bg-rose-500"}`}
                      style={{ width: `${Math.max(4, Math.round(item.progress))}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isFailed ? (
                    <button
                      type="button"
                      onClick={() => resumeDownload(item.id)}
                      className="w-9 h-9 rounded-full bg-rose-600/25 border border-rose-500/40 flex items-center justify-center text-rose-200 cursor-pointer"
                      aria-label="Повторити"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  ) : isPaused ? (
                    <button
                      type="button"
                      onClick={() => resumeDownload(item.id)}
                      className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
                      aria-label="Продовжити"
                    >
                      <Play className="w-4 h-4 fill-current" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => pauseDownload(item.id)}
                      className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
                      aria-label="Пауза"
                    >
                      <Pause className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteClick(item.id)}
                    className={`h-9 rounded-full flex items-center justify-center cursor-pointer ${
                      confirmDeleteId === item.id
                        ? "px-2.5 bg-rose-600 text-white text-[10px] font-bold"
                        : "w-9 bg-white/5 text-zinc-400 active:text-rose-400"
                    }`}
                    aria-label="Видалити"
                  >
                    {confirmDeleteId === item.id ? "Так?" : <Trash2 className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Completed */}
      <div className="space-y-2.5">
        <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
          Збережено на пристрої ({completed.length})
        </h2>
        {completed.length === 0 ? (
          <div className="py-12 text-center text-sm text-zinc-500">
            Поки що немає збережених відео. Відкрий будь-який фільм або серіал і натисни іконку завантаження.
          </div>
        ) : (
          <div className="space-y-2.5">
            {standaloneMovies.map((item) => {
              const size = item.totalBytes || item.bytesDownloaded;
              return (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] flex items-center gap-3"
                >
                  <img
                    src={item.posterUrl || fallbackImg}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.onerror = null;
                      e.currentTarget.src = fallbackImg;
                    }}
                    className="w-12 h-[72px] rounded-xl object-cover bg-zinc-900 shrink-0"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="text-sm font-bold text-white truncate">{item.title}</div>
                    <div className="text-[11px] text-zinc-400 truncate">
                      {item.quality}
                      {size > 0 ? ` · ${formatBytes(size)}` : ""}
                      {item.translatorName ? ` · ${item.translatorName}` : ""}
                    </div>
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Доступно без інтернету
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayOffline(item)}
                      className="w-10 h-10 rounded-full bg-rose-600 flex items-center justify-center text-white cursor-pointer"
                      aria-label="Дивитися офлайн"
                    >
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteClick(item.id)}
                      className={`h-9 rounded-full flex items-center justify-center cursor-pointer ${
                        confirmDeleteId === item.id
                          ? "px-2.5 bg-rose-600 text-white text-[10px] font-bold"
                          : "w-9 bg-white/5 text-zinc-400 active:text-rose-400"
                      }`}
                      aria-label="Видалити"
                    >
                      {confirmDeleteId === item.id ? "Так?" : <Trash2 className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              );
            })}

            {groupedSeries.map((group) => {
              const open = Boolean(expandedGroups[group.mediaId]);
              return (
                <div
                  key={group.mediaId}
                  className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGroups((prev) => ({
                        ...prev,
                        [group.mediaId]: !prev[group.mediaId],
                      }))
                    }
                    className="w-full p-3 flex items-center gap-3 text-left cursor-pointer"
                  >
                    <img
                      src={group.posterUrl || fallbackImg}
                      alt={group.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = fallbackImg;
                      }}
                      className="w-12 h-[72px] rounded-xl object-cover bg-zinc-900 shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="text-sm font-bold text-white truncate">{group.title}</div>
                      <div className="text-[11px] text-zinc-400">
                        {group.episodes.length} серій
                        {group.totalBytes > 0 ? ` · ${formatBytes(group.totalBytes)}` : ""}
                      </div>
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Збережено
                      </div>
                    </div>
                    {open ? (
                      <ChevronUp className="w-5 h-5 text-zinc-400 shrink-0" />
                    ) : (
                      <ChevronDown className="w-5 h-5 text-zinc-400 shrink-0" />
                    )}
                  </button>
                  {open && (
                    <div className="px-3 pb-3 space-y-1.5 border-t border-white/5 pt-2">
                      {group.episodes.map((ep) => {
                        const sz = ep.totalBytes || ep.bytesDownloaded;
                        return (
                          <div
                            key={ep.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/30"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-white">
                                S{ep.season}E{ep.episode} · {ep.quality}
                              </div>
                              {sz > 0 && (
                                <div className="text-[10px] text-zinc-400">{formatBytes(sz)}</div>
                              )}
                            </div>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onPlayOffline(ep)}
                                className="w-8 h-8 rounded-full bg-rose-600 flex items-center justify-center text-white cursor-pointer"
                              >
                                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteClick(ep.id)}
                                className={`h-8 rounded-full flex items-center justify-center cursor-pointer ${
                                  confirmDeleteId === ep.id
                                    ? "px-2 bg-rose-600 text-white text-[10px] font-bold"
                                    : "w-8 bg-white/5 text-zinc-400"
                                }`}
                              >
                                {confirmDeleteId === ep.id ? "Так?" : <Trash2 className="w-3.5 h-3.5" />}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
