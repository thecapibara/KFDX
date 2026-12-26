import React, { useEffect, useRef, useState } from "react";
import { Download, Info, Play, Star } from "lucide-react";
import type { MediaCard } from "@kfdx/tv-core";

interface MobileHeroProps {
  items: MediaCard[];
  backdrops: Record<string, string | null>;
  paused?: boolean;
  onPlay: (card: MediaCard) => void;
  onDownload?: (card: MediaCard) => void;
  onOpenDetails: (card: MediaCard) => void;
}

export const MobileHero: React.FC<MobileHeroProps> = ({
  items,
  backdrops,
  paused = false,
  onPlay,
  onDownload,
  onOpenDetails,
}) => {
  const slides = items.slice(0, 6);
  const [index, setIndex] = useState(0);
  const [isTouching, setIsTouching] = useState(false);
  const [dragX, setDragX] = useState(0);
  const touchRef = useRef<{ x: number; y: number } | null>(null);
  const axisRef = useRef<"x" | "y" | null>(null);
  const swipedRef = useRef(false);

  useEffect(() => {
    if (slides.length <= 1 || paused || isTouching) return;
    const t = window.setTimeout(() => {
      setIndex((i) => (i + 1) % slides.length);
    }, 8000);
    return () => window.clearTimeout(t);
  }, [index, slides.length, paused, isTouching]);

  if (slides.length === 0) {
    return <div className="w-full h-[380px] sm:h-[420px] bg-zinc-950 animate-pulse" />;
  }

  const current = slides[index] || slides[0];
  const key = current.id || current.url;
  const isSeries =
    current.entity_type?.toLowerCase().includes("series") ||
    current.entity_type?.toLowerCase().includes("серіал") ||
    Boolean(current.series_info);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    if (!t) return;
    setIsTouching(true);
    touchRef.current = { x: t.clientX, y: t.clientY };
    axisRef.current = null;
    swipedRef.current = false;
    setDragX(0);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchRef.current;
    const t = e.touches[0];
    if (!start || !t || slides.length <= 1) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (!axisRef.current && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      axisRef.current = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    }
    if (axisRef.current === "x") {
      setDragX(Math.max(-72, Math.min(72, dx * 0.35)));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchRef.current;
    const t = e.changedTouches[0];
    touchRef.current = null;
    axisRef.current = null;
    setIsTouching(false);
    setDragX(0);
    if (!start || !t || slides.length <= 1) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      swipedRef.current = true;
      setIndex((i) => (dx < 0 ? (i + 1) % slides.length : (i - 1 + slides.length) % slides.length));
    }
  };

  const handleTouchCancel = () => {
    touchRef.current = null;
    axisRef.current = null;
    setIsTouching(false);
    setDragX(0);
  };

  const handleHeroClick = () => {
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    onOpenDetails(current);
  };

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      onClick={handleHeroClick}
      className="relative w-full h-[410px] sm:h-[440px] md:h-[400px] overflow-hidden select-none cursor-pointer"
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={
          dragX
            ? { transform: `translate3d(${dragX * 0.35}px, 0, 0)`, transition: "none" }
            : {
                transform: "translate3d(0, 0, 0)",
                transition: "transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)",
              }
        }
      >
        {slides.map((s, idx) => {
          const sKey = s.id || s.url || String(idx);
          const sImg = backdrops[sKey] || s.poster;
          if (!sImg) return null;
          const active = idx === index;
          return (
            <img
              key={sKey}
              src={sImg}
              alt={s.title}
              decoding="async"
              referrerPolicy="no-referrer"
              className={`absolute inset-0 w-full h-full object-cover object-[center_20%] transition-[opacity,transform] duration-500 ease-out ${
                active ? "opacity-100 scale-100" : "opacity-0 scale-[1.03]"
              }`}
            />
          );
        })}
      </div>
      <div className="absolute inset-0 bg-black/15 pointer-events-none" />
      <div className="absolute top-0 inset-x-0 h-36 bg-gradient-to-b from-[var(--bg-base)]/95 via-[var(--bg-base)]/45 to-transparent pointer-events-none" />
      <div className="absolute bottom-0 inset-x-0 h-72 bg-gradient-to-t from-[var(--bg-base)] via-[var(--bg-base)]/85 to-transparent pointer-events-none" />
      <div className="hidden md:block absolute inset-y-0 left-0 w-2/3 bg-gradient-to-r from-[var(--bg-base)]/90 via-[var(--bg-base)]/45 to-transparent pointer-events-none" />

      <div className="relative z-10 h-full flex flex-col justify-end px-4 md:px-7 pb-5 space-y-2.5 max-w-xl">
        <div
          key={key}
          className="space-y-2 animate-hero-fade-up"
          style={
            dragX
              ? {
                  transform: `translate3d(${dragX}px, 0, 0)`,
                  opacity: Math.max(0.55, 1 - Math.abs(dragX) / 140),
                }
              : {
                  transition:
                    "transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s ease-out",
                }
          }
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold uppercase">
              {isSeries ? "Серіал" : "Фільм"}
            </span>
            {current.rating && (
              <span className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/35 text-amber-300 text-[10px] font-bold">
                <Star className="w-3 h-3 fill-amber-300" />
                {current.rating}
              </span>
            )}
            {current.misc_info && (
              <span className="px-2 py-0.5 rounded-md bg-black/55 border border-white/10 text-zinc-200 text-[10px] font-semibold">
                {current.misc_info}
              </span>
            )}
          </div>

          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white leading-tight line-clamp-2">
            {current.title}
          </h1>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onPlay(current);
            }}
            className="flex-1 md:flex-none md:px-6 h-11 rounded-2xl bg-rose-600 active:scale-[0.98] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-rose-950/50 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>Дивитися</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (onDownload) onDownload(current);
              else onOpenDetails(current);
            }}
            aria-label="Завантажити / деталі"
            className="w-11 h-11 rounded-2xl bg-white/12 border border-white/15 text-white flex items-center justify-center active:bg-white/20 cursor-pointer"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenDetails(current);
            }}
            aria-label="Деталі"
            className="w-11 h-11 rounded-2xl bg-white/12 border border-white/15 text-white flex items-center justify-center active:bg-white/20 cursor-pointer"
          >
            <Info className="w-4 h-4" />
          </button>
        </div>

        {slides.length > 1 && (
          <div className="flex items-center justify-center md:justify-start gap-1.5 pt-1.5">
            {slides.map((s, idx) => (
              <button
                key={s.id || s.url || idx}
                type="button"
                aria-label={`Слайд ${idx + 1}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setIndex(idx);
                }}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === index ? "w-5 bg-rose-500" : "w-1.5 bg-white/30"
                }`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
