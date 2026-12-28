import { useEffect, useState } from "react";

/**
 * UDX Cinema Streaming - Dynamic Accent & Background Theme Engine
 * Controls dynamic Tailwind v4 CSS variables, OLED pure black mode,
 * and persistent user customization.
 */

export type AccentColor = "crimson" | "amethyst" | "sapphire" | "emerald" | "amber";
export type BgTheme = "oled" | "obsidian";
export type DetailsCardStyle = "classic" | "tv";
export type LayoutMode = "desktop" | "tv2";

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
    tagline: "Фірмовий кінематографічний рубін UDX",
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

const BG_MAP: Record<BgTheme, { base: string; baseRgb: string; surface: string; elevated: string; card: string; border: string }> = {
  oled: {
    base: "#000000",
    baseRgb: "0, 0, 0",
    surface: "#050507",
    elevated: "#0f0f13",
    card: "rgba(255, 255, 255, 0.03)",
    border: "rgba(255, 255, 255, 0.08)",
  },
  obsidian: {
    base: "#09090b",
    baseRgb: "9, 9, 11",
    surface: "#111217",
    elevated: "#181920",
    card: "rgba(255, 255, 255, 0.05)",
    border: "rgba(255, 255, 255, 0.10)",
  },
};

export const getAccentColor = (): AccentColor => {
  if (typeof window === "undefined") return "crimson";
  try {
    const val = localStorage.getItem("udx_accent_color") ?? localStorage.getItem("rdx_accent_color");
    if (val && ["crimson", "amethyst", "sapphire", "emerald", "amber"].includes(val)) {
      return val as AccentColor;
    }
  } catch {}
  return "crimson";
};

export const setAccentColor = (accent: AccentColor) => {
  try {
    localStorage.setItem("udx_accent_color", accent);
    document.documentElement.setAttribute("data-accent", accent);
    const pal = ACCENT_PALETTES[accent] || ACCENT_PALETTES.crimson;
    document.documentElement.style.setProperty("--accent-200", pal.c200);
    document.documentElement.style.setProperty("--accent-300", pal.c300);
    document.documentElement.style.setProperty("--accent-400", pal.c400);
    document.documentElement.style.setProperty("--accent-500", pal.c500);
    document.documentElement.style.setProperty("--accent-600", pal.c600);
    document.documentElement.style.setProperty("--accent-700", pal.c700);
    document.documentElement.style.setProperty("--accent-900", pal.c900);
    document.documentElement.style.setProperty("--accent-950", pal.c950);
  } catch {}
};

export const getBgTheme = (): BgTheme => {
  if (typeof window === "undefined") return "oled";
  try {
    const val = localStorage.getItem("udx_bg_theme") ?? localStorage.getItem("rdx_bg_theme");
    if (val === "oled" || val === "obsidian") {
      return val as BgTheme;
    }
  } catch {}
  return "oled";
};

export const setBgTheme = (theme: BgTheme) => {
  try {
    localStorage.setItem("udx_bg_theme", theme);
    document.documentElement.setAttribute("data-bg", theme);
    const bg = BG_MAP[theme] || BG_MAP.oled;
    document.documentElement.style.setProperty("--bg-base", bg.base);
    document.documentElement.style.setProperty("--bg-base-rgb", bg.baseRgb);
    document.documentElement.style.setProperty("--bg-surface", bg.surface);
    document.documentElement.style.setProperty("--bg-elevated", bg.elevated);
    document.documentElement.style.setProperty("--bg-card", bg.card);
    document.documentElement.style.setProperty("--border-subtle", bg.border);
    if (document.body) {
      document.body.style.backgroundColor = bg.base;
    }
  } catch {}
};

export const getDetailsCardStyle = (): DetailsCardStyle => {
  if (typeof window === "undefined") return "classic";
  try {
    return (localStorage.getItem("udx_details_style") ?? localStorage.getItem("rdx_details_style")) === "tv" ? "tv" : "classic";
  } catch {
    return "classic";
  }
};

export const setDetailsCardStyle = (style: DetailsCardStyle): void => {
  try {
    localStorage.setItem("udx_details_style", style);
  } catch {}
};

const LAYOUT_MODE_KEY = "udx_layout_mode";
const LAYOUT_MODE_EVENT = "kfdx:layout-mode-changed";

export const getLayoutMode = (): LayoutMode => {
  if (typeof window === "undefined") return "desktop";
  try {
    return localStorage.getItem(LAYOUT_MODE_KEY) === "tv2" ? "tv2" : "desktop";
  } catch {
    return "desktop";
  }
};

export const setLayoutMode = (mode: LayoutMode): void => {
  try {
    localStorage.setItem(LAYOUT_MODE_KEY, mode);
    document.documentElement.setAttribute("data-layout", mode);
    window.dispatchEvent(new CustomEvent<LayoutMode>(LAYOUT_MODE_EVENT, { detail: mode }));
  } catch {}
};

export const useLayoutMode = (): LayoutMode => {
  const [mode, setMode] = useState<LayoutMode>(() => getLayoutMode());

  useEffect(() => {
    const handleCustom = (e: Event) => {
      const detail = (e as CustomEvent<LayoutMode>).detail;
      setMode(detail === "tv2" ? "tv2" : "desktop");
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === LAYOUT_MODE_KEY) {
        setMode(e.newValue === "tv2" ? "tv2" : "desktop");
      }
    };
    window.addEventListener(LAYOUT_MODE_EVENT, handleCustom);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(LAYOUT_MODE_EVENT, handleCustom);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  return mode;
};

export const getOledCare = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return (localStorage.getItem("udx_oled_care") ?? localStorage.getItem("rdx_oled_care")) === "true";
  } catch {
    return false;
  }
};

export const setOledCare = (enabled: boolean): void => {
  try {
    localStorage.setItem("udx_oled_care", String(enabled));
    if (enabled) {
      document.documentElement.setAttribute("data-oled-care", "on");
    } else {
      document.documentElement.removeAttribute("data-oled-care");
    }
  } catch {}
};

export const initThemes = () => {
  if (typeof window === "undefined") return;
  const accent = getAccentColor();
  const bg = getBgTheme();
  setAccentColor(accent);
  setBgTheme(bg);
  setOledCare(getOledCare());
  document.documentElement.setAttribute("data-layout", getLayoutMode());
};
