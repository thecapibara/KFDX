import React from "react";
import { LayoutGrid } from "lucide-react";
import { cn } from "../lib/utils";
import { setLayoutMode, useTvLayoutMode } from "../services/theme";
import { playButtonClickSound } from "../services/sound";

export const LayoutModeSelector: React.FC = () => {
  const layoutMode = useTvLayoutMode();

  return (
    <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
      <div className="flex items-center gap-3">
        <LayoutGrid className="w-5 h-5 text-rose-400" />
        <span className="text-base font-bold text-white">Макет інтерфейсу</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          data-tv-focusable
          onClick={() => {
            playButtonClickSound();
            setLayoutMode("tv2");
          }}
          className={cn(
            "flex flex-col gap-3 p-4 rounded-2xl border text-left transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
            layoutMode === "tv2"
              ? "bg-rose-600/15 border-rose-500 text-white"
              : "bg-black/40 border-white/10 text-zinc-300"
          )}
        >
          <div className="h-14 w-full rounded-lg bg-zinc-950 border border-white/10 p-1.5 flex gap-1.5 overflow-hidden">
            <div className="w-3.5 rounded bg-rose-500/35 border border-rose-500/60 shrink-0" />
            <div className="flex-1 flex flex-col gap-1">
              <div className="h-1.5 w-3/4 rounded-sm bg-white/15" />
              <div className="h-4 rounded-sm bg-gradient-to-r from-rose-500/35 to-white/5" />
              <div className="flex-1 grid grid-cols-4 gap-1">
                <div className="rounded-sm bg-rose-500/50" />
                <div className="rounded-sm bg-white/12" />
                <div className="rounded-sm bg-white/12" />
                <div className="rounded-sm bg-white/12" />
              </div>
            </div>
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <span>TV2 (Бокова панель)</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white">
                Новий
              </span>
            </div>
            <div className="text-xs text-zinc-400 mt-0.5">
              Ліва панель, що розгортається з пульта (Пошук, Каталог, Закладки, Налаштування)
            </div>
          </div>
        </button>

        <button
          type="button"
          data-tv-focusable
          onClick={() => {
            playButtonClickSound();
            setLayoutMode("legacy");
          }}
          className={cn(
            "flex flex-col gap-3 p-4 rounded-2xl border text-left transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
            layoutMode === "legacy"
              ? "bg-rose-600/15 border-rose-500 text-white"
              : "bg-black/40 border-white/10 text-zinc-300"
          )}
        >
          <div className="h-14 w-full rounded-lg bg-zinc-950 border border-white/10 p-1.5 flex flex-col gap-1 overflow-hidden">
            <div className="h-1.5 w-full rounded-sm bg-white/15" />
            <div className="h-5 rounded-sm bg-gradient-to-r from-rose-500/35 to-white/5" />
            <div className="flex-1 grid grid-cols-4 gap-1">
              <div className="rounded-sm bg-white/12" />
              <div className="rounded-sm bg-white/12" />
              <div className="rounded-sm bg-white/12" />
              <div className="rounded-sm bg-white/12" />
            </div>
          </div>
          <div>
            <div className="text-sm font-bold text-white">Legacy (Верхнє меню)</div>
            <div className="text-xs text-zinc-400 mt-0.5">
              Класичний вигляд з верхнім меню та тими самими стрічками
            </div>
          </div>
        </button>
      </div>
    </div>
  );
};
