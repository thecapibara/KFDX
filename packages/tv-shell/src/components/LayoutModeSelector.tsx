import React from "react";
import { LayoutGrid, Maximize2 } from "lucide-react";
import { cn } from "../lib/utils";
import {
  setLayoutMode,
  setUiScale,
  useTvLayoutMode,
  useUiScale,
  type UiScale,
} from "../services/theme";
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

const SCALE_OPTIONS: { id: UiScale; label: string; hint: string }[] = [
  { id: "auto", label: "Авто", hint: "Для ТВ 1080p" },
  { id: "100", label: "100%", hint: "Стандарт" },
  { id: "125", label: "125%", hint: "Середній" },
  { id: "150", label: "150%", hint: "Великий" },
];

export const UiScaleSelector: React.FC = () => {
  const uiScale = useUiScale();

  return (
    <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Maximize2 className="w-5 h-5 text-rose-400 shrink-0" />
          <div>
            <div className="text-base font-bold text-white">Масштаб інтерфейсу</div>
            <div className="text-xs text-zinc-400 mt-0.5">
              Автоматично збільшує інтерфейс на великих ТВ (Tizen / webOS 1080p)
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {SCALE_OPTIONS.map((opt) => {
          const active = uiScale === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              data-tv-focusable
              onClick={() => {
                playButtonClickSound();
                setUiScale(opt.id);
              }}
              className={cn(
                "p-3 rounded-xl border text-center transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                active
                  ? "bg-rose-600/20 border-rose-500 text-white"
                  : "bg-black/40 border-white/10 text-zinc-300 hover:bg-white/[0.06]"
              )}
            >
              <div className="text-sm font-bold">{opt.label}</div>
              <div className="text-[11px] text-zinc-400 mt-0.5">{opt.hint}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
