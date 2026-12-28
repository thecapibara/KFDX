import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Play, Info, Bookmark as BookmarkIcon, Star, ChevronLeft, ChevronRight } from "lucide-react";
import type { MediaCard } from "@kfdx/tv-core";
import { cn } from "../lib/utils";
import { getTvApi } from "../apiClient";
import { ukrainizeMiscInfo, ukrainizeSeriesInfo } from "../utils/ukrainize";

interface HeroBannerProps {
  items?: MediaCard[];
  media?: MediaCard | null;
  onPlay: (media: MediaCard) => void;
  onOpenDetails: (media: MediaCard) => void;
  onToggleBookmark?: (media: MediaCard) => void;
  isBookmarked?: boolean;
}

const ROTATION_INTERVAL_MS = 8000;

export const HeroBanner: React.FC<HeroBannerProps> = ({
  items,
  media,
  onPlay,
  onOpenDetails,
  onToggleBookmark,
  isBookmarked = false,
}) => {
  const slides = useMemo(() => {
    if (items && items.length > 0) return items.slice(0, 8);
    if (media) return [media];
    return [];
  }, [items, media]);

  const [currentIndex, setCurrentIndex] = useState(() => {
    if (slides.length > 1) {
      return Math.floor(Math.random() * Math.min(slides.length, 5));
    }
    return 0;
  });

  const [isHovered, setIsHovered] = useState(false);
  const [isFocusedWithin, setIsFocusedWithin] = useState(false);
  const [slideKey, setSlideKey] = useState(0);
  const [isVisible, setIsVisible] = useState(true);
  const [backdrops, setBackdrops] = useState<Record<string, string | null>>({});
  const bannerRef = useRef<HTMLDivElement>(null);

  // Lazy-load w1280 TMDB backdrop only for the active hero slide (avoids 8 concurrent requests on TV startup)
  useEffect(() => {
    const slide = slides[currentIndex] || slides[0];
    if (!slide) return;
    const key = slide.id || slide.url;
    if (backdrops[key] !== undefined) return;

    let isMounted = true;
    const yearMatch = slide.misc_info?.match(/\b(19\d\d|20\d\d)\b/)?.[0];
    const slideMediaType: "movie" | "tv" =
      slide.entity_type === "series" || slide.url.includes("/series/") ? "tv" : "movie";
    getTvApi().getBackdrop(slide.title, (slide as any).orig_title, yearMatch, slideMediaType).then((url) => {
      if (isMounted) {
        setBackdrops((prev) => ({ ...prev, [key]: url || null }));
      }
    });

    return () => {
      isMounted = false;
    };
  }, [slides, currentIndex, backdrops]);

  // Pause heavy animations and timer when user scrolls down away from the hero banner
  useEffect(() => {
    const el = bannerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsVisible(entry.isIntersecting);
      },
      { threshold: 0.05 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (currentIndex >= slides.length && slides.length > 0) {
      setCurrentIndex(0);
    }
  }, [slides.length, currentIndex]);

  const handleNext = useCallback(() => {
    if (slides.length <= 1) return;
    setCurrentIndex((prev) => (prev + 1) % slides.length);
    setSlideKey((k) => k + 1);
  }, [slides.length]);

  const handlePrev = useCallback(() => {
    if (slides.length <= 1) return;
    setCurrentIndex((prev) => (prev - 1 + slides.length) % slides.length);
    setSlideKey((k) => k + 1);
  }, [slides.length]);

  useEffect(() => {
    if (slides.length <= 1 || isHovered || isFocusedWithin || !isVisible) return;

    const timer = setInterval(() => {
      handleNext();
    }, ROTATION_INTERVAL_MS);

    return () => clearInterval(timer);
  }, [slides.length, isHovered, isFocusedWithin, isVisible, handleNext, slideKey]);

  if (slides.length === 0) {
    return null;
  }

  const currentMedia = slides[currentIndex] || slides[0];
  const activeKey = currentMedia.id || currentMedia.url;
  const currentBackdrop = backdrops[activeKey];

  const isSeries =
    currentMedia.entity_type?.toLowerCase().includes("series") ||
    currentMedia.entity_type?.toLowerCase().includes("серіал") ||
    Boolean(currentMedia.series_info);

  return (
    <div
      ref={bannerRef}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocusedWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setIsFocusedWithin(false);
        }
      }}
      className="relative w-full h-[54vh] min-h-[24rem] max-h-[38rem] overflow-hidden select-none group [contain:layout_paint]"
    >
      {/* 1. Backdrop Layer (Crisp w1280 TMDB Backdrop or Pure CSS Aurora Fallback) */}
      {currentBackdrop ? (
        <div
          key={`backdrop-${activeKey}`}
          className="absolute inset-0 pointer-events-none overflow-hidden rdx-anim-hero"
        >
          <img
            src={currentBackdrop}
            alt={currentMedia.title}
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center sm:object-[center_20%] opacity-90"
          />
        </div>
      ) : (
        <div
          key={`aurora-${activeKey}`}
          className="absolute inset-0 pointer-events-none overflow-hidden rdx-anim-hero"
          style={{
            background:
              "radial-gradient(ellipse 80% 70% at 75% 28%, var(--accent-950, #4c0519) 0%, rgba(var(--bg-base-rgb, 0, 0, 0), 0.92) 48%, var(--bg-base, #000000) 100%)",
          }}
        >
          <div
            className="absolute inset-0 opacity-35"
            style={{
              background:
                "radial-gradient(circle at 65% 45%, var(--accent-600, #e11d48) 0%, transparent 55%)",
            }}
          />
        </div>
      )}

      {/* 2. Single smooth left + bottom gradient scrim (theme-aware, no harsh double wall) */}
      <div
        className="absolute inset-0 pointer-events-none z-[5]"
        style={{
          background:
            "linear-gradient(to right, rgba(var(--bg-base-rgb, 0, 0, 0), 0.92) 0%, rgba(var(--bg-base-rgb, 0, 0, 0), 0.62) 28%, rgba(var(--bg-base-rgb, 0, 0, 0), 0.18) 54%, transparent 78%)",
        }}
      />
      <div
        className="absolute inset-0 pointer-events-none z-[5]"
        style={{
          background:
            "linear-gradient(to top, var(--bg-base, #000000) 0%, rgba(var(--bg-base-rgb, 0, 0, 0), 0.55) 32%, transparent 68%)",
        }}
      />
      <div
        className="absolute inset-x-0 top-0 h-[22%] pointer-events-none z-[5]"
        style={{
          background: "linear-gradient(to bottom, rgba(0, 0, 0, 0.28) 0%, transparent 100%)",
        }}
      />
      {/* Solid 3px bottom seam cover prevents subpixel GPU-layer bleed during scroll */}
      <div className="absolute inset-x-0 -bottom-px h-[3px] bg-[var(--bg-base,#000000)] pointer-events-none z-[6]" />

      {/* Content Container (Left-aligned text & actions) */}
      <div className="relative z-10 h-full flex flex-col justify-end px-[var(--tv-hero-px)] pt-16 pb-10 max-w-5xl space-y-4">
        {/* Badges Row */}
        <div
          key={`meta-${currentMedia.id || currentMedia.url}`}
          className="flex flex-wrap items-center gap-2.5 rdx-anim-slide-up"
        >
          <span className="px-2.5 py-0.5 rounded-lg text-xs font-bold uppercase tracking-wider bg-rose-600/90 text-white shadow-md shadow-rose-950/50 border border-rose-400/30">
            {isSeries ? "Серіал" : "Фільм"}
          </span>

          {currentMedia.series_info && (
            <span className="px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-white/10 text-zinc-200 border border-white/15">
              {ukrainizeSeriesInfo(currentMedia.series_info)}
            </span>
          )}

          {currentMedia.rating && (
            <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
              <span>{currentMedia.rating}</span>
            </div>
          )}

          {currentMedia.misc_info && (
            <span className="text-xs text-zinc-300 font-medium">
              {ukrainizeMiscInfo(currentMedia.misc_info)}
            </span>
          )}
        </div>

        {/* Title */}
        <h1
          key={`title-${currentMedia.id || currentMedia.url}`}
          className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight text-white line-clamp-2 rdx-anim-slide-up"
        >
          {currentMedia.title}
        </h1>

        {/* Actions Row */}
        <div data-tv-row="hero-actions" className="flex items-center gap-3 pt-2 flex-wrap">
          <button
            data-tv-focusable
            data-tv-autofocus
            onClick={() => onPlay(currentMedia)}
            className="flex items-center gap-2.5 px-6 py-3 rounded-2xl bg-rose-600 bg-gradient-to-r from-rose-700 via-rose-600 to-rose-500 hover:bg-rose-500 text-white font-bold text-sm shadow-xl shadow-rose-900/40 active:scale-95 focus:outline-none focus:ring-4 focus:ring-white/80 focus:scale-105 transition-[transform,opacity,background-color,border-color] cursor-pointer mr-3"
          >
            <Play className="w-5 h-5 fill-current" />
            <span>Дивитися зараз</span>
          </button>

          <button
            data-tv-focusable
            onClick={() => onOpenDetails(currentMedia)}
            className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-zinc-900/90 hover:bg-zinc-800 active:scale-95 text-white font-semibold text-sm border border-white/15 focus:outline-none focus:ring-4 focus:ring-rose-500 focus:scale-105 transition-[transform,opacity,background-color,border-color] cursor-pointer"
          >
            <Info className="w-4 h-4 text-zinc-300" />
            <span>Детальніше</span>
          </button>

          {onToggleBookmark && (
            <button
              data-tv-focusable
              onClick={() => onToggleBookmark(currentMedia)}
              title={isBookmarked ? "Видалити із закладок" : "Додати в закладки"}
              className={cn(
                "p-3 rounded-2xl border transition-[transform,opacity,background-color,border-color] cursor-pointer active:scale-95 focus:outline-none focus:ring-4 focus:ring-rose-500 focus:scale-105",
                isBookmarked
                  ? "bg-amber-500/20 text-amber-400 border-amber-500/40 hover:bg-amber-500/30"
                  : "bg-white/10 text-zinc-300 border-white/15 hover:bg-white/20 hover:text-white"
              )}
            >
              <BookmarkIcon
                className={cn("w-5 h-5", isBookmarked && "fill-amber-400")}
              />
            </button>
          )}

          {slides.length > 1 && (
            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                data-tv-focusable
                onClick={handlePrev}
                title="Попередній слайд"
                aria-label="Попередній слайд"
                className="p-3 rounded-2xl bg-white/10 hover:bg-white/20 text-zinc-200 hover:text-white border border-white/15 focus:outline-none focus:ring-4 focus:ring-rose-500 focus:scale-105 transition-[transform,opacity,background-color,border-color] cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <button
                type="button"
                data-tv-focusable
                onClick={handleNext}
                title="Наступний слайд"
                aria-label="Наступний слайд"
                className="p-3 rounded-2xl bg-white/10 hover:bg-white/20 text-zinc-200 hover:text-white border border-white/15 focus:outline-none focus:ring-4 focus:ring-rose-500 focus:scale-105 transition-[transform,opacity,background-color,border-color] cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Passive TV Slide Indicators at Bottom Right (no mouse arrows needed on TV) */}
      {slides.length > 1 && (
        <div className="absolute z-20 right-6 sm:right-10 bottom-10 flex items-center gap-2 px-3 py-2 rounded-full bg-zinc-950/90 border border-white/10 shadow-xl transform-gpu pointer-events-none">
          {slides.map((s, idx) => {
            const isActive = idx === currentIndex;
            return (
              <span
                key={s.id || s.url || idx}
                className={cn(
                  "h-2 rounded-full transition-[transform,opacity,background-color,border-color] duration-300 block",
                  isActive
                    ? "w-8 bg-rose-500 bg-gradient-to-r from-rose-600 to-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.7)]"
                    : "w-2 bg-white/25"
                )}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
