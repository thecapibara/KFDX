import { useEffect, useState } from "react";
import { mobileStorageKey } from "../config";

export type MobileAccent = "crimson" | "amethyst" | "sapphire" | "emerald" | "amber";
export type MobileBgTheme = "oled" | "obsidian";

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
    window.dispatchEvent(new CustomEvent("kfdx-mobile-wifi-only", { detail: enabled }));
  } catch {}
}

export function initMobileTheme(): void {
  if (typeof window === "undefined") return;
  setMobileAccent(getMobileAccent());
  setMobileBgTheme(getMobileBgTheme());
}

export function useIsTablet(): boolean {
  const [tablet, setTablet] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : false
  );
  useEffect(() => {
    const onResize = () => setTablet(window.innerWidth >= 768);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return tablet;
}
