import React, { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  Dices,
  Download,
  Home,
  Maximize,
  Minimize,
  Search,
  Settings,
} from "lucide-react";
import { cn } from "../lib/utils";
import { playButtonClickSound } from "../services/sound";
import type { NavTab } from "./TopBar";
import { WindowControls } from "./WindowControls";

const CATALOG_TABS: { id: NavTab; label: string }[] = [
  { id: "home", label: "Головна" },
  { id: "films", label: "Фільми" },
  { id: "series", label: "Серіали" },
  { id: "cartoons", label: "Мультфільми" },
  { id: "animation", label: "Аніме" },
  { id: "new", label: "Новинки" },
];

const RdxBrandMark: React.FC = () => (
  <svg
    viewBox="0 0 32 32"
    className="w-8 h-8 shrink-0 select-none"
    aria-hidden="true"
  >
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M6 4h10.8C22.4 4 26 7.3 26 12.1c0 3.5-1.9 6.2-5 7.4L26.5 28H20l-4.7-7.7h-3.6V28H6V4Zm5.7 5.2v6.2h4.7c2.3 0 3.8-1.2 3.8-3.1s-1.5-3.1-3.8-3.1h-4.7Z"
      fill="#FFFFFF"
    />
    <circle cx="15.3" cy="12.3" r="2.2" fill="var(--accent-500, #f43f5e)" />
  </svg>
);

export interface DesktopSideNavRailProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  onOpenSearch: () => void;
  onOpenRandomizer: () => void;
  onOpenSettings?: () => void;
  onOpenMirrorModal: () => void;
  activeDownloadsCount?: number;
}

export const DesktopSideNavRail: React.FC<DesktopSideNavRailProps> = ({
  activeTab,
  onTabChange,
  onOpenSearch,
  onOpenRandomizer,
  onOpenSettings,
  onOpenMirrorModal,
  activeDownloadsCount = 0,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const railRef = useRef<HTMLElement>(null);

  const isCatalogActive = activeTab !== "bookmarks" && activeTab !== "downloads";
  const isBookmarksActive = activeTab === "bookmarks";
  const isDownloadsActive = activeTab === "downloads";

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  const handleFocus = () => setIsExpanded(true);
  const handleBlur = (e: React.FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsExpanded(false);
    }
  };
  const handleMouseEnter = () => setIsExpanded(true);
  const handleMouseLeave = () => {
    if (railRef.current && !railRef.current.contains(document.activeElement)) {
      setIsExpanded(false);
    }
  };

  return (
    <div className="sticky top-0 h-screen w-[4.25rem] shrink-0 relative z-40 select-none">
      {/* Subtle dark scrim while rail is expanded */}
      <div
        aria-hidden="true"
        className={cn(
          "fixed inset-0 z-30 pointer-events-none transition-opacity duration-200 bg-black/50",
          isExpanded ? "opacity-100" : "opacity-0"
        )}
      />

      <aside
        ref={railRef}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={cn(
          "absolute top-0 bottom-0 left-0 z-40 flex flex-col justify-between py-4 px-2.5 bg-[var(--bg-base,#000000)] border-r transition-[width,border-color,box-shadow] duration-200 ease-out overflow-hidden",
          isExpanded
            ? "w-[14.75rem] px-3 border-white/15 shadow-2xl shadow-black"
            : "w-[4.25rem] border-white/[0.06]"
        )}
      >
        {/* Top: Brand Monogram + Main Rail Destinations */}
        <div className="space-y-4">
          <div
            onClick={() => {
              playButtonClickSound();
              onTabChange("home");
            }}
            className="flex items-center gap-3 px-2 h-10 overflow-hidden whitespace-nowrap cursor-pointer"
          >
            <RdxBrandMark />
            <span
              className={cn(
                "text-xl font-black tracking-tighter text-white transition-opacity duration-150",
                isExpanded ? "opacity-100" : "opacity-0 pointer-events-none"
              )}
            >
              RDX<span className="text-rose-500">.</span>
            </span>
          </div>

          <nav className="flex flex-col gap-1.5">
            <button
              type="button"
              title="Пошук (Ctrl+K)"
              onClick={() => {
                playButtonClickSound();
                onOpenSearch();
              }}
              className="relative flex items-center gap-3.5 h-11 px-3 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.07] focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left"
            >
              <Search className="w-5 h-5 shrink-0" />
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Пошук
              </span>
            </button>

            <button
              type="button"
              title="Каталог"
              onClick={() => {
                playButtonClickSound();
                if (activeTab === "bookmarks" || activeTab === "downloads") {
                  onTabChange("home");
                }
              }}
              className={cn(
                "relative flex items-center gap-3.5 h-11 px-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left",
                isCatalogActive
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:text-white hover:bg-white/[0.07]"
              )}
            >
              <Home className="w-5 h-5 shrink-0" />
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Каталог
              </span>
              {isCatalogActive && (
                <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-rose-500" />
              )}
            </button>

            <button
              type="button"
              title="Закладки"
              onClick={() => {
                playButtonClickSound();
                onTabChange("bookmarks");
              }}
              className={cn(
                "relative flex items-center gap-3.5 h-11 px-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left",
                isBookmarksActive
                  ? "bg-white/[0.08] text-white"
                  : "text-zinc-400 hover:text-white hover:bg-white/[0.07]"
              )}
            >
              <Bookmark className="w-5 h-5 shrink-0" />
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Закладки
              </span>
              {isBookmarksActive && (
                <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-rose-500" />
              )}
            </button>

            <button
              type="button"
              title={
                activeDownloadsCount > 0
                  ? `Завантаження: ${activeDownloadsCount} активних`
                  : "Завантаження"
              }
              onClick={() => {
                playButtonClickSound();
                onTabChange("downloads");
              }}
              className={cn(
                "relative flex items-center gap-3.5 h-11 px-3 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left",
                isDownloadsActive
                  ? "bg-white/[0.08] text-white"
                  : activeDownloadsCount > 0
                  ? "text-amber-400 hover:text-amber-300 hover:bg-white/[0.07]"
                  : "text-zinc-400 hover:text-white hover:bg-white/[0.07]"
              )}
            >
              <div className="relative shrink-0">
                <Download className="w-5 h-5" />
                {activeDownloadsCount > 0 && !isExpanded && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[9px] font-black flex items-center justify-center font-mono shadow-sm">
                    {activeDownloadsCount}
                  </span>
                )}
              </div>
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150 flex-1 truncate",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Завантаження
              </span>
              {activeDownloadsCount > 0 && isExpanded && (
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-600 text-white text-[10px] font-black flex items-center justify-center font-mono shadow-sm shrink-0">
                  {activeDownloadsCount}
                </span>
              )}
              {isDownloadsActive && (
                <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-rose-500" />
              )}
            </button>

            <button
              type="button"
              title="Що подивитись? (Рандомайзер)"
              onClick={() => {
                playButtonClickSound();
                onOpenRandomizer();
              }}
              className="relative flex items-center gap-3.5 h-11 px-3 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.07] focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left"
            >
              <Dices className="w-5 h-5 shrink-0" />
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Що подивитись?
              </span>
            </button>
          </nav>
        </div>

        {/* Bottom: Settings & Fullscreen */}
        <div className="space-y-1.5">
          <button
            type="button"
            title="Налаштування програми"
            onClick={() => {
              playButtonClickSound();
              const handler = onOpenSettings || onOpenMirrorModal;
              if (handler) handler();
            }}
            className="relative w-full flex items-center gap-3.5 h-11 px-3 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.07] focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left"
          >
            <Settings className="w-5 h-5 shrink-0" />
            <span
              className={cn(
                "text-sm font-semibold transition-opacity duration-150",
                isExpanded ? "opacity-100" : "opacity-0"
              )}
            >
              Налаштування
            </span>
          </button>

          <button
            type="button"
            title={isFullscreen ? "Вийти з повного екрану" : "На весь екран"}
            onClick={() => {
              playButtonClickSound();
              toggleFullscreen();
            }}
            className="relative w-full flex items-center gap-3.5 h-11 px-3 rounded-xl text-zinc-400 hover:text-white hover:bg-white/[0.07] focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600/25 focus:text-white transition-[background-color,color,border-color] duration-150 cursor-pointer whitespace-nowrap overflow-hidden text-left"
          >
            {isFullscreen ? (
              <Minimize className="w-5 h-5 shrink-0" />
            ) : (
              <Maximize className="w-5 h-5 shrink-0" />
            )}
            <span
              className={cn(
                "text-sm font-semibold transition-opacity duration-150",
                isExpanded ? "opacity-100" : "opacity-0"
              )}
            >
              {isFullscreen ? "Звичайний" : "Повний екран"}
            </span>
          </button>
        </div>
      </aside>
    </div>
  );
};

export interface DesktopTv2CategoryStripProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  overlay?: boolean;
}

export const DesktopTv2CategoryStrip: React.FC<DesktopTv2CategoryStripProps> = ({
  activeTab,
  onTabChange,
  overlay = false,
}) => {
  const showTabs = activeTab !== "bookmarks" && activeTab !== "downloads";

  return (
    <header
      data-tauri-drag-region
      className={cn(
        "w-full px-[var(--page-px)] py-3.5 flex items-center justify-between gap-4 select-none",
        overlay
          ? "absolute top-0 left-0 right-0 z-30 bg-gradient-to-b from-black/70 via-black/25 to-transparent"
          : "relative shrink-0 z-20"
      )}
    >
      {showTabs ? (
        <nav className="flex items-center gap-2 sm:gap-2.5 overflow-x-auto no-scrollbar min-w-0 py-0.5">
          {CATALOG_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  playButtonClickSound();
                  onTabChange(tab.id);
                }}
                className={cn(
                  "px-4 py-1.5 rounded-full text-xs sm:text-sm tracking-wide transition-[transform,opacity,background-color,border-color] duration-150 whitespace-nowrap cursor-pointer border focus:outline-none focus:ring-2 focus:ring-rose-500",
                  isActive
                    ? "bg-white text-zinc-950 border-white font-bold shadow-sm"
                    : "bg-white/[0.07] border-white/20 text-zinc-200 font-medium hover:text-white hover:bg-white/[0.12]"
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      ) : (
        <div className="flex-1 h-8" data-tauri-drag-region />
      )}

      <div className="flex items-center shrink-0">
        <WindowControls />
      </div>
    </header>
  );
};
