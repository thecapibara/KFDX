import React, { useState } from "react";
import { Check, Moon, Palette, Wifi, X } from "lucide-react";
import { getMobileShellConfig } from "../config";
import {
  MOBILE_ACCENTS,
  getMobileAccent,
  getMobileBgTheme,
  getWifiOnlyDownloads,
  setMobileAccent,
  setMobileBgTheme,
  setWifiOnlyDownloads,
  type MobileAccent,
  type MobileBgTheme,
} from "../services/theme";
import { mobilePlatform } from "../platform/bridge";

interface MobileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const MobileSettingsModal: React.FC<MobileSettingsModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [accent, setAccentState] = useState<MobileAccent>(getMobileAccent);
  const [bg, setBgState] = useState<MobileBgTheme>(getMobileBgTheme);
  const [wifiOnly, setWifiOnlyState] = useState<boolean>(getWifiOnlyDownloads);
  const cfg = getMobileShellConfig();

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-end md:items-center justify-center">
      <div className="w-full md:max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl md:rounded-3xl bg-[var(--bg-elevated)] border-t md:border border-white/15 p-5 space-y-5 safe-bottom animate-sheet-up">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-black text-white">Налаштування</h2>
            <p className="text-xs text-zinc-400">
              {cfg.brandShort} · версія {cfg.appVersion}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Accent */}
        <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Palette className="w-4 h-4 text-rose-400" />
            Колірний акцент
          </div>
          <div className="flex gap-3">
            {MOBILE_ACCENTS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setAccentState(opt.id);
                  setMobileAccent(opt.id);
                }}
                aria-label={opt.label}
                className={`w-10 h-10 rounded-full flex items-center justify-center cursor-pointer ${
                  accent === opt.id ? "ring-2 ring-white scale-110" : "opacity-80"
                }`}
                style={{ backgroundColor: opt.hex }}
              >
                {accent === opt.id && <Check className="w-5 h-5 text-white stroke-[3]" />}
              </button>
            ))}
          </div>
        </div>

        {/* Background */}
        <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Moon className="w-4 h-4 text-rose-400" />
            Тема фону
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setBgState("oled");
                setMobileBgTheme("oled");
              }}
              className={`p-3 rounded-xl border text-left cursor-pointer ${
                bg === "oled"
                  ? "bg-rose-600/15 border-rose-500 text-white"
                  : "bg-black/40 border-white/10 text-zinc-300"
              }`}
            >
              <div className="w-6 h-6 rounded-md bg-black border border-white/30 mb-1.5" />
              <div className="text-xs font-bold">True OLED</div>
              <div className="text-[10px] text-zinc-400">#000000</div>
            </button>
            <button
              type="button"
              onClick={() => {
                setBgState("obsidian");
                setMobileBgTheme("obsidian");
              }}
              className={`p-3 rounded-xl border text-left cursor-pointer ${
                bg === "obsidian"
                  ? "bg-rose-600/15 border-rose-500 text-white"
                  : "bg-black/40 border-white/10 text-zinc-300"
              }`}
            >
              <div className="w-6 h-6 rounded-md bg-[#14161f] border border-white/30 mb-1.5" />
              <div className="text-xs font-bold">Obsidian</div>
              <div className="text-[10px] text-zinc-400">#14161f</div>
            </button>
          </div>
        </div>

        {/* Downloads */}
        <button
          type="button"
          onClick={() => {
            const next = !wifiOnly;
            setWifiOnlyState(next);
            setWifiOnlyDownloads(next);
            mobilePlatform.downloads.setWifiOnly(next);
          }}
          className="w-full p-4 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <Wifi className="w-4 h-4 text-rose-400 shrink-0" />
            <div>
              <div className="text-sm font-bold text-white">Завантажувати лише по Wi-Fi</div>
              <div className="text-[11px] text-zinc-400">Економить мобільний трафік</div>
            </div>
          </div>
          <span
            className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center ${
              wifiOnly ? "bg-rose-500 justify-end" : "bg-zinc-700 justify-start"
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-white" />
          </span>
        </button>
      </div>
    </div>
  );
};
