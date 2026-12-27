import { useEffect, useState } from "react";
import { mobileStorageKey } from "../config";
import { mobilePlatform } from "../platform/bridge";

export type MobileAccent = "crimson" | "amethyst" | "sapphire" | "emerald" | "amber";
export type MobileBgTheme = "oled" | "obsidian";
export type MobilePreferredQuality = "auto" | "1080p" | "720p" | "480p";
export type MobileAudioBoost = 100 | 150 | 200;
export type MobileSeekStep = 5 | 10 | 15 | 30;

export interface MobileLabsConfig {
  enabled: boolean;
  lutPreset: string;
  lutIntensity: number;
  contrast: number;
  saturation: number;
  warmth: number;
}

export const MOBILE_LUT_PRESETS: { id: string; name: string; subtitle: string }[] = [
  { id: "none", name: "Без LUT", subtitle: "Оригінал" },
  { id: "kodak_2383", name: "Kodak 2383", subtitle: "Кіноплівка" },
  { id: "teal_orange", name: "Teal & Orange", subtitle: "Блокбастер" },
  { id: "fuji_eterna", name: "Fuji Eterna", subtitle: "М'яка плівка" },
  { id: "warm_vintage", name: "Warm Vintage", subtitle: "Теплий 70-х" },
  { id: "anime_vivid", name: "Anime Vivid", subtitle: "Соковитий" },
  { id: "neo_noir", name: "Neo Noir", subtitle: "Кіношне Ч/Б" },
  { id: "oled_cinema", name: "OLED Cinema", subtitle: "Глибокий чорний" },
];

export const DEFAULT_LABS_CONFIG: MobileLabsConfig = {
  enabled: false,
  lutPreset: "none",
  lutIntensity: 70,
  contrast: 0,
  saturation: 0,
  warmth: 0,
};

export const MOBILE_ACCENTS: { id: MobileAccent; label: string; hex: string }[] = [
  { id: "crimson", label: "Crimson", hex: "#f43f5e" },
  { id: "amethyst", label: "Amethyst", hex: "#a855f7" },
  { id: "sapphire", label: "Sapphire", hex: "#3b82f6" },
  { id: "emerald", label: "Emerald", hex: "#10b981" },
  { id: "amber", label: "Amber", hex: "#f59e0b" },
];

const PALETTES: Record<
  MobileAccent,
  { c200: string; c300: string; c400: string; c500: string; c600: string; c700: string; c900: string; c950: string }
> = {
  crimson: { c200: "#fecdd3", c300: "#fda4af", c400: "#fb7185", c500: "#f43f5e", c600: "#e11d48", c700: "#be123c", c900: "#881337", c950: "#4c0519" },
  amethyst: { c200: "#e9d5ff", c300: "#d8b4fe", c400: "#c084fc", c500: "#a855f7", c600: "#9333ea", c700: "#7e22ce", c900: "#581c87", c950: "#3b0764" },
  sapphire: { c200: "#bfdbfe", c300: "#93c5fd", c400: "#60a5fa", c500: "#3b82f6", c600: "#2563eb", c700: "#1d4ed8", c900: "#1e3a8a", c950: "#172554" },
  emerald: { c200: "#a7f3d0", c300: "#6ee7b7", c400: "#34d399", c500: "#10b981", c600: "#059669", c700: "#047857", c900: "#064e3b", c950: "#022c22" },
  amber: { c200: "#fde68a", c300: "#fcd34d", c400: "#fbbf24", c500: "#f59e0b", c600: "#d97706", c700: "#b45309", c900: "#78350f", c950: "#451a03" },
};

const BG_MAP: Record<MobileBgTheme, { base: string; rgb: string; surface: string; elevated: string; card: string; border: string }> = {
  oled: { base: "#000000", rgb: "0, 0, 0", surface: "#07070a", elevated: "#111116", card: "rgba(255,255,255,0.045)", border: "rgba(255,255,255,0.09)" },
  obsidian: { base: "#14161f", rgb: "20, 22, 31", surface: "#1c1f2b", elevated: "#252938", card: "rgba(255,255,255,0.06)", border: "rgba(255,255,255,0.12)" },
};

const hexToRgb = (hex: string): string => {
  const c = hex.replace("#", "");
  const n = parseInt(c, 16);
  if (Number.isNaN(n)) return "244, 63, 94";
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

export function getMobileAccent(): MobileAccent {
  try {
    const v = localStorage.getItem(mobileStorageKey("accent_color"));
    if (v && v in PALETTES) return v as MobileAccent;
  } catch {}
  return "crimson";
}

export function setMobileAccent(accent: MobileAccent): void {
  try {
    localStorage.setItem(mobileStorageKey("accent_color"), accent);
    const p = PALETTES[accent] || PALETTES.crimson;
    const s = document.documentElement.style;
    document.documentElement.setAttribute("data-accent", accent);
    s.setProperty("--accent-200", p.c200);
    s.setProperty("--accent-300", p.c300);
    s.setProperty("--accent-400", p.c400);
    s.setProperty("--accent-400-rgb", hexToRgb(p.c400));
    s.setProperty("--accent-500", p.c500);
    s.setProperty("--accent-500-rgb", hexToRgb(p.c500));
    s.setProperty("--accent-600", p.c600);
    s.setProperty("--accent-600-rgb", hexToRgb(p.c600));
    s.setProperty("--accent-700", p.c700);
    s.setProperty("--accent-900", p.c900);
    s.setProperty("--accent-950", p.c950);
  } catch {}
}

export function getMobileBgTheme(): MobileBgTheme {
  try {
    const v = localStorage.getItem(mobileStorageKey("bg_theme"));
    if (v === "oled" || v === "obsidian") return v;
  } catch {}
  return "oled";
}

export function setMobileBgTheme(bg: MobileBgTheme): void {
  try {
    localStorage.setItem(mobileStorageKey("bg_theme"), bg);
    const m = BG_MAP[bg] || BG_MAP.oled;
    const s = document.documentElement.style;
    document.documentElement.setAttribute("data-bg", bg);
    s.setProperty("--bg-base", m.base);
    s.setProperty("--bg-base-rgb", m.rgb);
    s.setProperty("--bg-surface", m.surface);
    s.setProperty("--bg-elevated", m.elevated);
    s.setProperty("--bg-card", m.card);
    s.setProperty("--border-subtle", m.border);
    if (document.body) document.body.style.backgroundColor = m.base;
  } catch {}
}

export function getOledCare(): boolean {
  try {
    return localStorage.getItem(mobileStorageKey("oled_care")) === "true";
  } catch {
    return false;
  }
}

export function setOledCare(enabled: boolean): void {
  try {
    localStorage.setItem(mobileStorageKey("oled_care"), String(enabled));
    document.documentElement.setAttribute("data-oled-care", enabled ? "on" : "off");
  } catch {}
}

export function getWifiOnlyDownloads(): boolean {
  try {
    const v = localStorage.getItem(mobileStorageKey("wifi_only_dl"));
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
}

export function setWifiOnlyDownloads(enabled: boolean): void {
  try {
    localStorage.setItem(mobileStorageKey("wifi_only_dl"), String(enabled));
    mobilePlatform.downloads.setWifiOnly(enabled);
    window.dispatchEvent(new CustomEvent("kfdx-mobile-wifi-only", { detail: enabled }));
  } catch {}
}

export function getPreferredQuality(): MobilePreferredQuality {
  try {
    const v = localStorage.getItem(mobileStorageKey("pref_quality"));
    if (v === "auto" || v === "1080p" || v === "720p" || v === "480p") return v;
  } catch {}
  return "auto";
}

export function setPreferredQuality(q: MobilePreferredQuality): void {
  try {
    localStorage.setItem(mobileStorageKey("pref_quality"), q);
  } catch {}
}

export function getPreferredTranslator(): string {
  try {
    return localStorage.getItem(mobileStorageKey("pref_translator")) || "";
  } catch {
    return "";
  }
}

export function setPreferredTranslator(name: string): void {
  try {
    localStorage.setItem(mobileStorageKey("pref_translator"), name.trim());
  } catch {}
}

export function getAutoplayNext(): boolean {
  try {
    const v = localStorage.getItem(mobileStorageKey("autoplay_next"));
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
}

export function setAutoplayNext(enabled: boolean): void {
  try {
    localStorage.setItem(mobileStorageKey("autoplay_next"), String(enabled));
  } catch {}
}

export function getSeekStepSec(): MobileSeekStep {
  try {
    const n = Number(localStorage.getItem(mobileStorageKey("seek_step")));
    if (n === 5 || n === 10 || n === 15 || n === 30) return n;
  } catch {}
  return 10;
}

export function setSeekStepSec(sec: MobileSeekStep): void {
  try {
    localStorage.setItem(mobileStorageKey("seek_step"), String(sec));
  } catch {}
}

export function getGesturesEnabled(): boolean {
  try {
    const v = localStorage.getItem(mobileStorageKey("gestures_enabled"));
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
}

export function setGesturesEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(mobileStorageKey("gestures_enabled"), String(enabled));
  } catch {}
}

export function getAudioBoost(): MobileAudioBoost {
  try {
    const n = Number(localStorage.getItem(mobileStorageKey("audio_boost")));
    if (n === 100 || n === 150 || n === 200) return n;
  } catch {}
  return 100;
}

export function setAudioBoost(percent: MobileAudioBoost): void {
  try {
    localStorage.setItem(mobileStorageKey("audio_boost"), String(percent));
    mobilePlatform.player.setAudioBoost(percent);
  } catch {}
}

export function getDohEnabled(): boolean {
  try {
    const v = localStorage.getItem(mobileStorageKey("doh_enabled"));
    return v === null ? true : v === "true";
  } catch {
    return true;
  }
}

export function setDohEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(mobileStorageKey("doh_enabled"), String(enabled));
    mobilePlatform.app.setNetworkConfig(enabled, getProxyUrl());
  } catch {}
}

export function getProxyUrl(): string {
  try {
    return localStorage.getItem(mobileStorageKey("proxy_url")) || "";
  } catch {
    return "";
  }
}

export function setProxyUrl(url: string): void {
  try {
    const clean = url.trim();
    localStorage.setItem(mobileStorageKey("proxy_url"), clean);
    mobilePlatform.app.setNetworkConfig(getDohEnabled(), clean);
  } catch {}
}

export function getLabsConfig(): MobileLabsConfig {
  try {
    const raw = localStorage.getItem(mobileStorageKey("labs_config"));
    if (raw) {
      return { ...DEFAULT_LABS_CONFIG, ...(JSON.parse(raw) as Partial<MobileLabsConfig>) };
    }
  } catch {}
  return { ...DEFAULT_LABS_CONFIG };
}

export function setLabsConfig(cfg: MobileLabsConfig): void {
  try {
    localStorage.setItem(mobileStorageKey("labs_config"), JSON.stringify(cfg));
    mobilePlatform.player.setVideoEffects(JSON.stringify(cfg));
  } catch {}
}

export function initMobileTheme(): void {
  if (typeof window === "undefined") return;
  setMobileAccent(getMobileAccent());
  setMobileBgTheme(getMobileBgTheme());
  setOledCare(getOledCare());
  mobilePlatform.app.setNetworkConfig(getDohEnabled(), getProxyUrl());
  mobilePlatform.downloads.setWifiOnly(getWifiOnlyDownloads());
  mobilePlatform.player.setVideoEffects(JSON.stringify(getLabsConfig()));
}

export function useIsTablet(): boolean {
  const check = () =>
    typeof window !== "undefined"
      ? Math.min(window.innerWidth, window.innerHeight) >= 600
      : false;
  const [tablet, setTablet] = useState(check);
  useEffect(() => {
    const onResize = () => setTablet(check());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return tablet;
}
