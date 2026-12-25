import React, { useEffect, useState, useRef } from "react";
import { Bookmark, Clock, Home, Search, Settings } from "lucide-react";
import type { MirrorStatus } from "@kfdx/tv-core";
import { cn } from "../lib/utils";
import { getTvShellConfig } from "../config";
import { playButtonClickSound } from "../services/sound";
import { getTvApi } from "../apiClient";
import { focusFirstInScope, useTvBack } from "../hooks/useTvNavigation";
import type { NavTab } from "./TopBar";

const CATALOG_TABS: { id: NavTab; label: string }[] = [
  { id: "home", label: "Головна" },
  { id: "films", label: "Фільми" },
  { id: "series", label: "Серіали" },
  { id: "cartoons", label: "Мультфільми" },
  { id: "animation", label: "Аніме" },
  { id: "new", label: "Новинки" },
];

const BrandMark: React.FC<{ brandShort: string }> = ({ brandShort }) => {
  const isUdx = brandShort.toUpperCase().startsWith("U");
  if (isUdx) {
    return (
      <svg
        viewBox="0 0 32 32"
        className="w-8 h-8 shrink-0 select-none"
        aria-hidden="true"
      >
        <path
          d="M5 4h5.6v13.6c0 3.5 2.1 5.8 5.4 5.8s5.4-2.3 5.4-5.8V4H27v13.8C27 24.4 22.7 28.5 16 28.5S5 24.4 5 17.8V4Z"
          fill="#FFFFFF"
        />
        <path
          d="M13.2 10.6c0-.9 1-1.4 1.7-.9l6.3 4c.7.4.7 1.4 0 1.8l-6.3 4c-.7.5-1.7 0-1.7-.9v-8Z"
          fill="var(--accent-500, #f43f5e)"
        />
      </svg>
    );
  }
  return (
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
};

interface SideNavRailProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  onOpenSearch: () => void;
  onOpenSettings?: () => void;
  onOpenMirrorModal?: () => void;
  mirrorStatus?: MirrorStatus | null;
  activeMirrorUrl?: string;
}

export const SideNavRail: React.FC<SideNavRailProps> = ({
  activeTab,
  onTabChange,
  onOpenSearch,
  onOpenSettings,
  onOpenMirrorModal,
  mirrorStatus,
  activeMirrorUrl,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [timeString, setTimeString] = useState("");
  const [dateString, setDateString] = useState("");
  const railRef = useRef<HTMLElement>(null);
  const { brandTitle, brandShort } = getTvShellConfig();
  const brandMain = brandTitle.endsWith(".") ? brandTitle.slice(0, -1) : brandTitle;
  const brandDot = brandTitle.endsWith(".") ? "." : "";

  const isCatalogActive = activeTab !== "bookmarks";
  const isBookmarksActive = activeTab === "bookmarks";

  useTvBack(isExpanded, () => {
    setIsExpanded(false);
    focusFirstInScope();
  });

  useEffect(() => {
    let isMounted = true;
    const updateTime = () => {
      const now = new Date();
      if (isMounted) {
        const rawDate = now
          .toLocaleDateString("uk-UA", {
            weekday: "short",
            day: "numeric",
            month: "short",
          })
          .replace(/\.$/, "");
        setDateString(rawDate.charAt(0).toUpperCase() + rawDate.slice(1));
      }
      getTvApi()
        .getSystemTime()
        .then((time) => {
          if (isMounted && time) setTimeString(time);
        })
        .catch(() => {
          if (isMounted) {
            setTimeString(
              now.toLocaleTimeString("uk-UA", {
                hour: "2-digit",
                minute: "2-digit",
              })
            );
          }
        });
    };

    updateTime();
    const interval = setInterval(updateTime, 10000);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, []);

  const mirrorHost = (() => {
    if (!activeMirrorUrl) return "";
    try {
      return new URL(activeMirrorUrl).hostname;
    } catch {
      return activeMirrorUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
    }
  })();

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
    <div className="w-[4.25rem] shrink-0 relative z-40 select-none">
      {/* Subtle dark scrim while rail is expanded (no backdrop-filter for Tizen/webOS) */}
      <div
        aria-hidden="true"
        className={cn(
          "fixed inset-0 z-30 pointer-events-none transition-opacity duration-200 bg-black/55",
          isExpanded ? "opacity-100" : "opacity-0"
        )}
      />

      <aside
        ref={railRef}
        data-tv-rail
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
          <div className="flex items-center gap-3 px-2 h-10 overflow-hidden whitespace-nowrap">
            <BrandMark brandShort={brandShort} />
            <span
              className={cn(
                "text-xl font-black tracking-tighter text-white transition-opacity duration-150",
                isExpanded ? "opacity-100" : "opacity-0 pointer-events-none"
              )}
            >
              {brandMain}
              {brandDot && <span className="text-rose-500">{brandDot}</span>}
            </span>
          </div>

          <nav className="flex flex-col gap-1.5">
            <button
              type="button"
              data-tv-focusable
              title="Пошук"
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
              data-tv-focusable
              title="Каталог"
              onClick={() => {
                playButtonClickSound();
                if (activeTab === "bookmarks") {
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
              {isCatalogActive && (
                <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-rose-500" />
              )}
              <Home className="w-5 h-5 shrink-0" />
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Каталог
              </span>
            </button>

            <button
              type="button"
              data-tv-focusable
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
              {isBookmarksActive && (
                <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-rose-500" />
              )}
              <Bookmark className="w-5 h-5 shrink-0" />
              <span
                className={cn(
                  "text-sm font-semibold transition-opacity duration-150",
                  isExpanded ? "opacity-100" : "opacity-0"
                )}
              >
                Закладки
              </span>
            </button>
          </nav>
        </div>

        {/* Bottom: Settings, Optional Mirror Status (RDX-TV), and Always-Visible Clock */}
        <div className="space-y-2">
          <button
            type="button"
            data-tv-focusable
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

          {activeMirrorUrl && (
            <button
              type="button"
              data-tv-focusable
              title="Дзеркало HDRezka / Налаштування мережі"
              onClick={() => {
                playButtonClickSound();
                const handler = onOpenMirrorModal || onOpenSettings;
                if (handler) handler();
              }}
              className={cn(
                "w-full flex items-center h-8 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.06] focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-white/10 focus:text-white transition-[background-color,color] cursor-pointer overflow-hidden whitespace-nowrap",
                isExpanded ? "px-3 gap-2.5 justify-start" : "justify-center"
              )}
            >
              <span
                className={cn(
                  "w-2 h-2 rounded-full shrink-0",
                  mirrorStatus?.online
                    ? "bg-emerald-400"
                    : mirrorStatus
                    ? "bg-amber-400"
                    : "bg-emerald-400"
                )}
              />
              {isExpanded && (
                <span className="text-xs font-mono truncate">{mirrorHost}</span>
              )}
            </button>
          )}

          {timeString && (
            <div className="border-t border-white/[0.08] pt-2.5 mt-1">
              {isExpanded ? (
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.04] whitespace-nowrap overflow-hidden">
                  <div className="flex items-center gap-2 min-w-0">
                    <Clock className="w-4 h-4 text-zinc-400 shrink-0" />
                    <span className="text-base font-bold text-white tabular-nums tracking-tight font-mono">
                      {timeString}
                    </span>
                  </div>
                  {dateString && (
                    <span className="text-xs font-medium text-zinc-400 truncate">
                      {dateString}
                    </span>
                  )}
                </div>
              ) : (
                <div className="w-full text-center font-mono tabular-nums text-xs font-semibold text-zinc-300 tracking-tight py-1">
                  {timeString}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};

interface Tv2TopBarProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  overlay?: boolean;
}

export const Tv2TopBar: React.FC<Tv2TopBarProps> = ({
  activeTab,
  onTabChange,
  overlay = false,
}) => {
  return (
    <header
      className={cn(
        "w-full px-[var(--tv-px)] pt-5 pb-4 flex items-center gap-4 select-none",
        overlay
          ? "absolute top-0 left-0 right-0 z-30 bg-gradient-to-b from-black/75 via-black/30 to-transparent"
          : "relative shrink-0 z-20 bg-transparent"
      )}
    >
      <nav
        data-tv-row="topbar"
        className="flex items-center gap-2 sm:gap-2.5 px-1 py-1 overflow-x-auto no-scrollbar min-w-0"
      >
        {CATALOG_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-tv-focusable
              onClick={() => {
                playButtonClickSound();
                onTabChange(tab.id);
              }}
              className={cn(
                "px-4 py-1.5 rounded-full text-xs sm:text-sm tracking-wide transition-[transform,opacity,background-color,border-color] duration-150 whitespace-nowrap cursor-pointer border focus:outline-none focus:ring-2 focus:ring-rose-500 focus:bg-rose-600 focus:border-rose-400 focus:text-white",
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
    </header>
  );
};
