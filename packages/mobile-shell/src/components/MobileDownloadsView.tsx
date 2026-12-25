import React from "react";
import { CheckCircle2, Pause, Play, Trash2, WifiOff } from "lucide-react";
import {
  formatBytes,
  pauseDownload,
  removeDownload,
  resumeDownload,
} from "../services/downloads";
import { mobilePlatform, type MobileDownloadRecord } from "../platform/bridge";

interface MobileDownloadsViewProps {
  items: MobileDownloadRecord[];
  onPlayOffline: (item: MobileDownloadRecord) => void;
}

export const MobileDownloadsView: React.FC<MobileDownloadsViewProps> = ({
  items,
  onPlayOffline,
}) => {
  const storage = mobilePlatform.downloads.getStorageInfo();
  const active = items.filter((i) => i.status !== "completed");
  const done = items.filter((i) => i.status === "completed");
  const totalBytes = Math.max(1, storage.usedBytes + storage.freeBytes);
  const usedPct = storage.usedBytes > 0 ? Math.min(100, (storage.usedBytes / totalBytes) * 100) : 0;

  return (
    <div className="px-4 pt-3 pb-24 space-y-5 safe-top max-w-3xl">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-black tracking-tight text-white">Завантаження</h1>
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold">
          <WifiOff className="w-3 h-3" />
          Офлайн готовий
        </span>
      </div>

      {/* Storage bar */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)] space-y-2">
        <div className="flex justify-between text-xs font-semibold text-zinc-200">
          <span>Зайнято: {formatBytes(storage.usedBytes)}</span>
          <span className="text-zinc-400">Вільно: {formatBytes(storage.freeBytes)}</span>
        </div>
        <div className="h-2 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-rose-600 to-rose-400 rounded-full"
            style={{ width: `${usedPct}%` }}
          />
        </div>
        <p className="text-[11px] text-zinc-400">
          Збережені відео доступні без світла та інтернету (ExoPlayer DownloadService)
        </p>
      </div>

      {active.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-sm font-bold text-zinc-300">У процесі ({active.length})</h2>
          {active.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)]"
            >
              <img
                src={item.posterUrl}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="w-12 h-[72px] rounded-xl object-cover bg-zinc-900 shrink-0"
              />
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-sm font-bold text-white truncate">
                  {item.title}
                  {item.season && item.episode ? ` · S${item.season}E${item.episode}` : ""}
                </div>
                <div className="text-[11px] text-zinc-400">
                  {item.quality} · {Math.round(item.progress)}% ·{" "}
                  {item.status === "paused"
                    ? "Пауза"
                    : item.status === "failed"
                    ? "Помилка"
                    : "Завантаження..."}
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-rose-500 rounded-full"
                    style={{ width: `${Math.min(100, item.progress)}%` }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    item.status === "paused" ? resumeDownload(item.id) : pauseDownload(item.id)
                  }
                  className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
                >
                  {item.status === "paused" ? (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  ) : (
                    <Pause className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => removeDownload(item.id)}
                  className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center text-zinc-400 active:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="space-y-2.5">
        <h2 className="text-sm font-bold text-zinc-300">
          Збережено на пристрої ({done.length})
        </h2>
        {done.length === 0 ? (
          <div className="py-14 text-center text-sm text-zinc-500 rounded-2xl border border-dashed border-white/10">
            Тут з’являться завантажені фільми та серії для перегляду офлайн
          </div>
        ) : (
          done.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-3 p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-subtle)]"
            >
              <img
                src={item.posterUrl}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="w-12 h-[72px] rounded-xl object-cover bg-zinc-900 shrink-0"
              />
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-sm font-bold text-white truncate">
                  {item.title}
                  {item.season && item.episode ? ` · S${item.season}E${item.episode}` : ""}
                </div>
                <div className="text-[11px] text-zinc-400 truncate">
                  {item.quality}
                  {item.translatorName ? ` · ${item.translatorName}` : ""}
                  {item.totalBytes > 0 ? ` · ${formatBytes(item.totalBytes)}` : ""}
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                  <CheckCircle2 className="w-3 h-3" />
                  Доступно без інтернету
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onPlayOffline(item)}
                  className="w-10 h-10 rounded-full bg-rose-600 flex items-center justify-center text-white cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </button>
                <button
                  type="button"
                  onClick={() => removeDownload(item.id)}
                  className="w-9 h-9 rounded-full bg-white/5 flex items-center justify-center text-zinc-400 active:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
