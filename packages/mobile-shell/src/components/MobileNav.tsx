import React, { useEffect, useState } from "react";
import { Bookmark, Download, Home, LayoutGrid, Search, Settings } from "lucide-react";
import { getMobileShellConfig } from "../config";
import { BrandMark } from "./BrandMark";

export type MobileTab = "home" | "catalog" | "search" | "downloads" | "bookmarks";

interface MobileNavProps {
  activeTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
  onOpenSettings: () => void;
  activeDownloadsCount: number;
  isTablet: boolean;
}

const NAV_ITEMS: { id: MobileTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "home", label: "Головна", icon: Home },
  { id: "catalog", label: "Каталог", icon: LayoutGrid },
  { id: "search", label: "Пошук", icon: Search },
  { id: "downloads", label: "Офлайн", icon: Download },
  { id: "bookmarks", label: "Закладки", icon: Bookmark },
];

export const MobileNav: React.FC<MobileNavProps> = ({
  activeTab,
  onTabChange,
  onOpenSettings,
  activeDownloadsCount,
  isTablet,
}) => {
  const { brandShort } = getMobileShellConfig();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    let baseWidth = window.innerWidth;
    let baseHeight = window.innerHeight;
    const onResize = () => {
      const vw = window.innerWidth;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      if (Math.abs(vw - baseWidth) > 80) {
        baseWidth = vw;
        baseHeight = vh;
        setKeyboardOpen(false);
        return;
      }
      const tag = document.activeElement?.tagName;
      const inputFocused = tag === "INPUT" || tag === "TEXTAREA";
      setKeyboardOpen(inputFocused && baseHeight - vh > 150);
    };
    const onOrientation = () => {
      baseWidth = window.innerWidth;
      baseHeight = window.innerHeight;
      setKeyboardOpen(false);
    };
    window.visualViewport.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onOrientation);
    return () => {
      window.visualViewport?.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onOrientation);
    };
  }, []);

  if (isTablet) {
    return (
      <aside className="sticky top-0 h-screen w-[72px] shrink-0 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] flex flex-col items-center justify-between py-5 safe-top safe-bottom select-none z-30">
        <div className="flex flex-col items-center gap-5 w-full">
          <button
            type="button"
            onClick={() => onTabChange("home")}
            className="p-1.5 cursor-pointer"
            aria-label={brandShort}
          >
            <BrandMark brandShort={brandShort} className="w-8 h-8" />
          </button>

          <nav className="flex flex-col items-center gap-2 w-full px-2">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onTabChange(id)}
                  className={`relative w-full py-2.5 rounded-2xl flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                    active
                      ? "bg-rose-500/20 text-white border border-rose-500/40"
                      : "text-zinc-400 active:bg-white/10"
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  <span className="text-[9px] font-semibold leading-none">{label}</span>
                  {id === "downloads" && activeDownloadsCount > 0 && (
                    <span className="absolute top-1.5 right-2 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                      {activeDownloadsCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="p-3 rounded-2xl text-zinc-400 active:bg-white/10 cursor-pointer"
          aria-label="Налаштування"
        >
          <Settings className="w-5 h-5" />
        </button>
      </aside>
    );
  }

  if (keyboardOpen) return null;

  return (
    <nav className="fixed bottom-0 inset-x-0 z-40 bg-[var(--bg-surface)]/95 border-t border-[var(--border-subtle)] safe-bottom select-none">
      <div className="grid grid-cols-5 h-16 px-1">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className={`relative flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                active ? "text-white" : "text-zinc-500 active:text-zinc-200"
              }`}
            >
              {active && (
                <span className="absolute top-0 w-8 h-[3px] rounded-b-full bg-rose-500" />
              )}
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-semibold leading-none">{label}</span>
              {id === "downloads" && activeDownloadsCount > 0 && (
                <span className="absolute top-2 right-[22%] min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {activeDownloadsCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
};
