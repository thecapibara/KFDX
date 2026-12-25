/**
 * RDX Cinema Streaming - Dynamic Accent & Background Theme Engine
 * Controls dynamic Tailwind v4 CSS variables, OLED pure black mode,
 * and persistent user customization.
 */

import { useState, useEffect } from "react";
import { storageKey } from "../config";

export type AccentColor = "crimson" | "amethyst" | "sapphire" | "emerald" | "amber";
export type BgTheme = "oled" | "obsidian";
export type TvLayoutMode = "tv2" | "legacy";
export type UiScale = "auto" | "100" | "125" | "150";

export const TV_LAYOUT_MODE_EVENT = "kfdx-tv-layout-mode-change";
export const TV_UI_SCALE_EVENT = "kfdx-tv-ui-scale-change";

export interface AccentOption {
  id: AccentColor;
  name: string;
  tagline: string;
  hex: string;
}

export const ACCENT_OPTIONS: AccentOption[] = [
  {
    id: "crimson",
    name: "Obsidian Crimson",
    tagline: "Фірмовий кінематографічний рубін RDX",
    hex: "#e11d48",
  },
  {
    id: "amethyst",
    name: "Neon Amethyst",
    tagline: "Кіберпанк-неон та глибокий пурпур",
    hex: "#a855f7",
  },
  {
    id: "sapphire",
    name: "Sapphire Cinema",
    tagline: "Шляхетний синій у стилі Prime Video",
    hex: "#3b82f6",
  },
  {
    id: "emerald",
    name: "Emerald Matrix",
    tagline: "Свіжий смарагдовий цифровий відтінок",
    hex: "#10b981",
  },
  {
    id: "amber",
    name: "Amber Gold",
    tagline: "Теплий бурштиновий у стилі преміум-кінозалу",
    hex: "#f59e0b",
  },
];

export interface AccentPalette {
  c200: string;
  c300: string;
  c400: string;
  c500: string;
  c600: string;
  c700: string;
  c900: string;
  c950: string;
}

export const ACCENT_PALETTES: Record<AccentColor, AccentPalette> = {
  crimson: {
    c200: "#fecdd3",
    c300: "#fda4af",
    c400: "#fb7185",
    c500: "#f43f5e",
    c600: "#e11d48",
    c700: "#be123c",
    c900: "#881337",
    c950: "#4c0519",
  },
  amethyst: {
    c200: "#e9d5ff",
    c300: "#d8b4fe",
    c400: "#c084fc",
    c500: "#a855f7",
    c600: "#9333ea",
    c700: "#7e22ce",
    c900: "#581c87",
    c950: "#3b0764",
  },
  sapphire: {
    c200: "#bfdbfe",
    c300: "#93c5fd",
    c400: "#60a5fa",
    c500: "#3b82f6",
    c600: "#2563eb",
    c700: "#1d4ed8",
    c900: "#1e3a8a",
    c950: "#172554",
  },
  emerald: {
    c200: "#a7f3d0",
    c300: "#6ee7b7",
    c400: "#34d399",
    c500: "#10b981",
    c600: "#059669",
    c700: "#047857",
    c900: "#064e3b",
    c950: "#022c22",
  },
  amber: {
    c200: "#fde68a",
    c300: "#fcd34d",
    c400: "#fbbf24",
    c500: "#f59e0b",
    c600: "#d97706",
    c700: "#b45309",
    c900: "#78350f",
    c950: "#451a03",
  },
};

export const ACCENT_MAP = ACCENT_PALETTES;

const BG_MAP: Record<BgTheme, { base: string; surface: string; elevated: string; card: string; border: string }> = {
  oled: {
    base: "#000000",
    surface: "#050507",
    elevated: "#0f0f13",
    card: "rgba(255, 255, 255, 0.03)",
    border: "rgba(255, 255, 255, 0.08)",
  },
  obsidian: {
    base: "#09090b",
    surface: "#111217",
    elevated: "#181920",
    card: "rgba(255, 255, 255, 0.05)",
    border: "rgba(255, 255, 255, 0.10)",
  },
};

export const getAccentColor = (): AccentColor => {
  if (typeof window === "undefined") return "crimson";
  try {
    const val = localStorage.getItem(storageKey("accent_color"));
    if (val && ["crimson", "amethyst", "sapphire", "emerald", "amber"].includes(val)) {
      return val as AccentColor;
    }
  } catch {}
  return "crimson";
};

function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace("#", "").trim();
  const full = clean.length === 3 ? clean.replace(/(.)/g, "$1$1") : clean;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return "225, 29, 72";
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
}

export const setAccentColor = (accent: AccentColor) => {
  try {
    localStorage.setItem(storageKey("accent_color"), accent);
    document.documentElement.setAttribute("data-accent", accent);
    const pal = ACCENT_PALETTES[accent] || ACCENT_PALETTES.crimson;
    document.documentElement.style.setProperty("--accent-200", pal.c200);
    document.documentElement.style.setProperty("--accent-300", pal.c300);
    document.documentElement.style.setProperty("--accent-400", pal.c400);
    document.documentElement.style.setProperty("--accent-400-rgb", hexToRgbTriplet(pal.c400));
    document.documentElement.style.setProperty("--accent-500", pal.c500);
    document.documentElement.style.setProperty("--accent-500-rgb", hexToRgbTriplet(pal.c500));
    document.documentElement.style.setProperty("--accent-600", pal.c600);
    document.documentElement.style.setProperty("--accent-600-rgb", hexToRgbTriplet(pal.c600));
    document.documentElement.style.setProperty("--accent-700", pal.c700);
    document.documentElement.style.setProperty("--accent-900", pal.c900);
    document.documentElement.style.setProperty("--accent-950", pal.c950);
    document.documentElement.style.setProperty("--accent-950-rgb", hexToRgbTriplet(pal.c950));
  } catch {}
};

export const getBgTheme = (): BgTheme => {
  if (typeof window === "undefined") return "oled";
  try {
    const val = localStorage.getItem(storageKey("bg_theme"));
    if (val === "oled" || val === "obsidian") {
      return val as BgTheme;
    }
  } catch {}
  return "oled";
};

export const setBgTheme = (theme: BgTheme) => {
  try {
    localStorage.setItem(storageKey("bg_theme"), theme);
    document.documentElement.setAttribute("data-bg", theme);
    const bg = BG_MAP[theme] || BG_MAP.oled;
    document.documentElement.style.setProperty("--bg-base", bg.base);
    document.documentElement.style.setProperty("--bg-base-rgb", hexToRgbTriplet(bg.base));
    document.documentElement.style.setProperty("--bg-surface", bg.surface);
    document.documentElement.style.setProperty("--bg-surface-rgb", hexToRgbTriplet(bg.surface));
    document.documentElement.style.setProperty("--bg-elevated", bg.elevated);
    document.documentElement.style.setProperty("--bg-elevated-rgb", hexToRgbTriplet(bg.elevated));
    document.documentElement.style.setProperty("--bg-card", bg.card);
    document.documentElement.style.setProperty("--border-subtle", bg.border);
    if (document.body) {
      document.body.style.backgroundColor = bg.base;
    }
  } catch {}
};

export const getOledCare = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(storageKey("oled_care")) === "true";
  } catch {
    return false;
  }
};

export const setOledCare = (enabled: boolean): void => {
  try {
    localStorage.setItem(storageKey("oled_care"), String(enabled));
    if (enabled) {
      document.documentElement.setAttribute("data-oled-care", "on");
    } else {
      document.documentElement.removeAttribute("data-oled-care");
    }
  } catch {}
};

export const getLayoutMode = (): TvLayoutMode => {
  if (typeof window === "undefined") return "tv2";
  try {
    const val = localStorage.getItem(storageKey("layout_mode"));
    if (val === "tv2" || val === "legacy") {
      return val;
    }
  } catch {}
  return "tv2";
};

export const setLayoutMode = (mode: TvLayoutMode): void => {
  try {
    localStorage.setItem(storageKey("layout_mode"), mode);
    document.documentElement.setAttribute("data-layout", mode);
    window.dispatchEvent(new CustomEvent<TvLayoutMode>(TV_LAYOUT_MODE_EVENT, { detail: mode }));
  } catch {}
};

export const useTvLayoutMode = (): TvLayoutMode => {
  const [mode, setMode] = useState<TvLayoutMode>(() => getLayoutMode());

  useEffect(() => {
    const handleChange = (e: Event) => {
      const next = (e as CustomEvent<TvLayoutMode>).detail;
      if (next === "tv2" || next === "legacy") {
        setMode(next);
      } else {
        setMode(getLayoutMode());
      }
    };
    window.addEventListener(TV_LAYOUT_MODE_EVENT, handleChange);
    return () => window.removeEventListener(TV_LAYOUT_MODE_EVENT, handleChange);
  }, []);

  return mode;
};

let uiScaleResizeBound = false;

export const getUiScale = (): UiScale => {
  if (typeof window === "undefined") return "auto";
  try {
    const val = localStorage.getItem(storageKey("ui_scale"));
    if (val === "auto" || val === "100" || val === "125" || val === "150") {
      return val;
    }
  } catch {}
  return "auto";
};

export const applyUiScale = (scale?: UiScale): void => {
  if (typeof window === "undefined") return;
  const effective = scale ?? getUiScale();
  let fontPx = 16;

  if (effective === "125") {
    fontPx = 20;
  } else if (effective === "150") {
    fontPx = 24;
  } else if (effective === "auto") {
    const w = window.innerWidth || 0;
    const isTv =
      /Tizen|SMART-TV|Web0S|webOS|NetCast/i.test(navigator.userAgent) ||
      Boolean((window as { RDXAndroid?: unknown }).RDXAndroid);
    if (isTv && w >= 1400) {
      fontPx = Math.round(Math.min(24, Math.max(19, (w / 1380) * 16)) * 10) / 10;
    }
  }

  document.documentElement.style.fontSize = `${fontPx}px`;
};

export const setUiScale = (scale: UiScale): void => {
  try {
    localStorage.setItem(storageKey("ui_scale"), scale);
    applyUiScale(scale);
    window.dispatchEvent(new CustomEvent<UiScale>(TV_UI_SCALE_EVENT, { detail: scale }));
  } catch {}
};

export const useUiScale = (): UiScale => {
  const [scale, setScale] = useState<UiScale>(() => getUiScale());

  useEffect(() => {
    const handleChange = (e: Event) => {
      const next = (e as CustomEvent<UiScale>).detail;
      if (next === "auto" || next === "100" || next === "125" || next === "150") {
        setScale(next);
      } else {
        setScale(getUiScale());
      }
    };
    window.addEventListener(TV_UI_SCALE_EVENT, handleChange);
    return () => window.removeEventListener(TV_UI_SCALE_EVENT, handleChange);
  }, []);

  return scale;
};

export const initThemes = () => {
  if (typeof window === "undefined") return;
  const accent = getAccentColor();
  const bg = getBgTheme();
  setAccentColor(accent);
  setBgTheme(bg);
  setOledCare(getOledCare());
  setLayoutMode(getLayoutMode());
  applyUiScale(getUiScale());

  if (!uiScaleResizeBound) {
    uiScaleResizeBound = true;
    let resizeTimer: number | undefined;
    window.addEventListener("resize", () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => applyUiScale(), 120);
    });
  }
};
