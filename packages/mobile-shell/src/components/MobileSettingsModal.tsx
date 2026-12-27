import React, { useEffect, useState } from "react";
import {
  Activity,
  Check,
  Database,
  Download,
  ExternalLink,
  Info,
  Loader2,
  Moon,
  Palette,
  Play,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import type { SourceStatus } from "@kfdx/tv-core";
import type { SyncEngine } from "@kfdx/sync-core";
import { MobileSyncSection } from "./MobileSyncSection";
import { getMobileShellConfig, mobileStorageKey } from "../config";
import {
  DEFAULT_LABS_CONFIG,
  MOBILE_ACCENTS,
  MOBILE_LUT_PRESETS,
  getAudioBoost,
  getAutoplayNext,
  getDohEnabled,
  getGesturesEnabled,
  getLabsConfig,
  getMobileAccent,
  getMobileBgTheme,
  getOledCare,
  getPreferredQuality,
  getPreferredTranslator,
  getProxyUrl,
  getSeekStepSec,
  getWifiOnlyDownloads,
  setAudioBoost,
  setAutoplayNext,
  setDohEnabled,
  setGesturesEnabled,
  setLabsConfig,
  setMobileAccent,
  setMobileBgTheme,
  setOledCare,
  setPreferredQuality,
  setPreferredTranslator,
  setProxyUrl,
  setSeekStepSec,
  setWifiOnlyDownloads,
  type MobileAccent,
  type MobileAudioBoost,
  type MobileBgTheme,
  type MobileLabsConfig,
  type MobilePreferredQuality,
  type MobileSeekStep,
} from "../services/theme";
import { clearAllDownloads } from "../services/downloads";
import { mobilePlatform, type MobileOtaProgress } from "../platform/bridge";

type SettingsTab = "appearance" | "player" | "network" | "data" | "about";

interface MobileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCheckSources?: () => Promise<SourceStatus[]>;
  onClearHistory?: () => void;
  syncController?: SyncEngine;
  extraSections?: React.ReactNode;
}

interface UpdateInfo {
  version: string;
  tag: string;
  notes: string;
  apkUrl: string;
  htmlUrl: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

const TABS: { id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "appearance", label: "Вигляд", icon: Palette },
  { id: "player", label: "Плеєр", icon: Play },
  { id: "network", label: "Мережа", icon: Wifi },
  { id: "data", label: "Дані", icon: Database },
  { id: "about", label: "Про", icon: Info },
];

export const MobileSettingsModal: React.FC<MobileSettingsModalProps> = ({
  isOpen,
  onClose,
  onCheckSources,
  onClearHistory,
  syncController,
  extraSections,
}) => {
  const cfg = getMobileShellConfig();
  const [tab, setTab] = useState<SettingsTab>("appearance");

  const [accent, setAccentState] = useState<MobileAccent>(getMobileAccent);
  const [bg, setBgState] = useState<MobileBgTheme>(getMobileBgTheme);
  const [oledCare, setOledCareState] = useState<boolean>(getOledCare);

  const [prefQuality, setPrefQualityState] = useState<MobilePreferredQuality>(getPreferredQuality);
  const [prefTranslator, setPrefTranslatorState] = useState<string>(getPreferredTranslator);
  const [autoplayNext, setAutoplayNextState] = useState<boolean>(getAutoplayNext);
  const [seekStep, setSeekStepState] = useState<MobileSeekStep>(getSeekStepSec);
  const [gestures, setGesturesState] = useState<boolean>(getGesturesEnabled);
  const [boost, setBoostState] = useState<MobileAudioBoost>(getAudioBoost);
  const [labs, setLabsState] = useState<MobileLabsConfig>(getLabsConfig);

  const [wifiOnly, setWifiOnlyState] = useState<boolean>(getWifiOnlyDownloads);
  const [dohEnabled, setDohEnabledState] = useState<boolean>(getDohEnabled);
  const [proxyUrl, setProxyUrlState] = useState<string>(getProxyUrl);
  const [sourcesStatus, setSourcesStatus] = useState<SourceStatus[]>([]);
  const [checkingSources, setCheckingSources] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [otaProgress, setOtaProgress] = useState<MobileOtaProgress | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setAccentState(getMobileAccent());
    setBgState(getMobileBgTheme());
    setOledCareState(getOledCare());
    setPrefQualityState(getPreferredQuality());
    setPrefTranslatorState(getPreferredTranslator());
    setAutoplayNextState(getAutoplayNext());
    setSeekStepState(getSeekStepSec());
    setGesturesState(getGesturesEnabled());
    setBoostState(getAudioBoost());
    setLabsState(getLabsConfig());
    setWifiOnlyState(getWifiOnlyDownloads());
    setDohEnabledState(getDohEnabled());
    setProxyUrlState(getProxyUrl());
    return mobilePlatform.onBack(onClose);
  }, [isOpen, onClose]);

  useEffect(() => {
    const onWifi = (e: Event) => {
      const val = (e as CustomEvent<boolean>).detail;
      if (typeof val === "boolean") setWifiOnlyState(val);
    };
    window.addEventListener("kfdx-mobile-wifi-only", onWifi);
    return () => window.removeEventListener("kfdx-mobile-wifi-only", onWifi);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [isOpen]);

  useEffect(() => {
    return mobilePlatform.app.onOtaProgress((p) => {
      setOtaProgress(p);
      if (p.status === "error") {
        setUpdateMsg(`Помилка: ${p.error || "не вдалося завантажити"}`);
      }
    });
  }, []);

  if (!isOpen) return null;

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2200);
  };

  const updateLabs = (patch: Partial<MobileLabsConfig>) => {
    const next = { ...labs, ...patch };
    setLabsState(next);
    setLabsConfig(next);
  };

  const toggleLabsEnabled = () => {
    const turningOn = !labs.enabled;
    const isUntouched =
      labs.lutPreset === "none" &&
      labs.contrast === 0 &&
      labs.saturation === 0 &&
      labs.warmth === 0;
    updateLabs(
      turningOn && isUntouched
        ? { enabled: true, lutPreset: "kodak_2383" }
        : { enabled: turningOn }
    );
  };

  const runCheckSources = async () => {
    if (!onCheckSources || checkingSources) return;
    setCheckingSources(true);
    try {
      const res = await onCheckSources();
      setSourcesStatus(res);
    } catch {
      flash("Не вдалося перевірити джерела");
    } finally {
      setCheckingSources(false);
    }
  };

  const checkForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateMsg(null);
    setUpdateInfo(null);
    try {
      const res = await fetch(`https://api.github.com/repos/${cfg.githubRepo}/releases?per_page=20`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const releases = (await res.json()) as Array<{
        tag_name: string;
        body?: string;
        html_url: string;
        assets?: Array<{ name: string; browser_download_url: string }>;
      }>;
      const match = releases.find((r) => r.tag_name?.startsWith(cfg.releaseTagPrefix));
      if (!match) {
        setUpdateMsg("Релізів поки не знайдено.");
        return;
      }
      const latestVer = match.tag_name.slice(cfg.releaseTagPrefix.length);
      if (compareSemver(latestVer, cfg.appVersion) > 0) {
        const arm64 = match.assets?.find((a) => a.name.includes("arm64") && a.name.endsWith(".apk"));
        const universal = match.assets?.find((a) => a.name.endsWith(".apk"));
        setUpdateInfo({
          version: latestVer,
          tag: match.tag_name,
          notes: (match.body || "").slice(0, 400),
          apkUrl: arm64?.browser_download_url || universal?.browser_download_url || match.html_url,
          htmlUrl: match.html_url,
        });
      } else {
        setUpdateMsg(`У вас найновіша версія (${cfg.appVersion})`);
      }
    } catch (e) {
      setUpdateMsg(e instanceof Error ? e.message : "Не вдалося перевірити оновлення");
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-end md:items-center justify-center overscroll-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full md:max-w-lg max-h-[90vh] flex flex-col rounded-t-3xl md:rounded-3xl bg-[var(--bg-elevated)] border-t md:border border-white/15 animate-sheet-up overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-xl font-black text-white">Налаштування</h2>
            <p className="text-xs text-zinc-400">
              {cfg.brandShort} · версія {cfg.appVersion}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити"
            className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab strip */}
        <div className="px-4 pb-3 flex gap-1.5 overflow-x-auto no-scrollbar shrink-0 border-b border-white/10">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-full text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                tab === id
                  ? "bg-rose-600 text-white"
                  : "bg-white/[0.06] text-zinc-300"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto overscroll-contain space-y-4 safe-bottom no-scrollbar">
          {toast && (
            <div className="p-2.5 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-xs font-semibold text-emerald-200 text-center">
              {toast}
            </div>
          )}

          {tab === "appearance" && (
            <>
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

              <ToggleRow
                icon={<Shield className="w-4 h-4 text-rose-400" />}
                title="OLED Care (м'який текст)"
                subtitle="Зменшує яскравість білого UI-тексту до ~82% для ночі"
                checked={oledCare}
                onChange={(v) => {
                  setOledCareState(v);
                  setOledCare(v);
                }}
              />
            </>
          )}

          {tab === "player" && (
            <>
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Якість за замовчуванням
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {(["auto", "1080p", "720p", "480p"] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => {
                        setPrefQualityState(q);
                        setPreferredQuality(q);
                      }}
                      className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        prefQuality === q
                          ? "bg-rose-600/20 border-rose-500 text-white"
                          : "bg-black/30 border-white/10 text-zinc-300"
                      }`}
                    >
                      {q === "auto" ? "Авто" : q}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Бажана озвучка (ключове слово)
                </div>
                <input
                  type="text"
                  value={prefTranslator}
                  onChange={(e) => {
                    const val = (e.target as HTMLInputElement).value;
                    setPrefTranslatorState(val);
                    setPreferredTranslator(val);
                  }}
                  placeholder="Наприклад: Дубляж, Цікава Ідея, Postmodern"
                  className="w-full h-10 px-3 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Крок перемотки
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {([5, 10, 15, 30] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => {
                        setSeekStepState(s);
                        setSeekStepSec(s);
                      }}
                      className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        seekStep === s
                          ? "bg-rose-600/20 border-rose-500 text-white"
                          : "bg-black/30 border-white/10 text-zinc-300"
                      }`}
                    >
                      {s} с
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2.5">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Підсилення звуку (LoudnessEnhancer)
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {([100, 150, 200] as const).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => {
                        setBoostState(b);
                        setAudioBoost(b);
                      }}
                      className={`py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                        boost === b
                          ? "bg-rose-600/20 border-rose-500 text-white"
                          : "bg-black/30 border-white/10 text-zinc-300"
                      }`}
                    >
                      {b}%
                    </button>
                  ))}
                </div>
              </div>

              <ToggleRow
                icon={<Play className="w-4 h-4 text-rose-400" />}
                title="Автоперехід на наступну серію"
                subtitle="Таймер 5 секунд після завершення серії"
                checked={autoplayNext}
                onChange={(v) => {
                  setAutoplayNextState(v);
                  setAutoplayNext(v);
                }}
              />

              <ToggleRow
                icon={<Sparkles className="w-4 h-4 text-rose-400" />}
                title="Жести в плеєрі"
                subtitle="Свайп для перемотки, яскравості та гучності"
                checked={gestures}
                onChange={(v) => {
                  setGesturesState(v);
                  setGesturesEnabled(v);
                }}
              />

              {/* Labs Lite */}
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-emerald-500/25 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-emerald-400" />
                    <div>
                      <div className="text-sm font-bold text-white">Labs Lite (Відео)</div>
                      <div className="text-[10px] text-zinc-400">
                        3D LUT, контраст, насиченість і теплота (Media3 GPU)
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {labs.enabled && (
                      <button
                        type="button"
                        onClick={() => updateLabs({ ...DEFAULT_LABS_CONFIG, enabled: true })}
                        className="px-2.5 py-1 rounded-lg bg-white/10 text-[10px] font-bold text-zinc-200 cursor-pointer"
                      >
                        Скинути
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={toggleLabsEnabled}
                      className={`w-10 h-6 rounded-full p-0.5 flex items-center cursor-pointer ${
                        labs.enabled ? "bg-emerald-500 justify-end" : "bg-zinc-700 justify-start"
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white" />
                    </button>
                  </div>
                </div>

                {labs.enabled && (
                  <>
                    <div className="grid grid-cols-2 gap-1.5">
                      {MOBILE_LUT_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => updateLabs({ lutPreset: p.id })}
                          className={`p-2 rounded-xl border text-left cursor-pointer ${
                            labs.lutPreset === p.id
                              ? "bg-emerald-500/20 border-emerald-400 text-white"
                              : "bg-black/35 border-white/10 text-zinc-300"
                          }`}
                        >
                          <div className="text-[11px] font-bold">{p.name}</div>
                          <div className="text-[9px] text-zinc-400">{p.subtitle}</div>
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2 text-xs text-zinc-300">
                      <div className={labs.lutPreset === "none" ? "opacity-45 pointer-events-none" : ""}>
                        <SliderRow
                          label={
                            labs.lutPreset === "none"
                              ? "Інтенсивність LUT (оберіть пресет)"
                              : "Інтенсивність LUT"
                          }
                          value={labs.lutIntensity}
                          min={0}
                          max={100}
                          suffix="%"
                          onChange={(v) => updateLabs({ lutIntensity: v })}
                        />
                      </div>
                      <SliderRow
                        label="Контраст"
                        value={labs.contrast}
                        min={-30}
                        max={40}
                        onChange={(v) => updateLabs({ contrast: v })}
                      />
                      <SliderRow
                        label="Насиченість"
                        value={labs.saturation}
                        min={-40}
                        max={50}
                        onChange={(v) => updateLabs({ saturation: v })}
                      />
                      <SliderRow
                        label="Теплота"
                        value={labs.warmth}
                        min={-30}
                        max={30}
                        onChange={(v) => updateLabs({ warmth: v })}
                      />
                    </div>
                  </>
                )}
              </div>
            </>
          )}

          {tab === "network" && (
            <>
              <ToggleRow
                icon={<Wifi className="w-4 h-4 text-rose-400" />}
                title="Завантажувати лише по Wi-Fi"
                subtitle="Економить мобільний трафік"
                checked={wifiOnly}
                onChange={(v) => {
                  setWifiOnlyState(v);
                  setWifiOnlyDownloads(v);
                  mobilePlatform.downloads.setWifiOnly(v);
                }}
              />

              <ToggleRow
                icon={<Shield className="w-4 h-4 text-rose-400" />}
                title="DNS-over-HTTPS (1.1.1.1)"
                subtitle="Обхід блокувань провайдера в Android"
                checked={dohEnabled}
                onChange={(v) => {
                  setDohEnabledState(v);
                  setDohEnabled(v);
                }}
              />

              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Власний HTTP-проксі (необов'язково)
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={proxyUrl}
                    onChange={(e) => setProxyUrlState((e.target as HTMLInputElement).value)}
                    placeholder="http://192.168.1.10:8080"
                    className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setProxyUrl(proxyUrl);
                      flash("Збережено налаштування мережі");
                    }}
                    className="px-3.5 rounded-xl bg-rose-600 text-xs font-bold text-white cursor-pointer"
                  >
                    OK
                  </button>
                </div>
              </div>

              {onCheckSources && (
                <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <Activity className="w-4 h-4 text-rose-400" />
                      Стан джерел
                    </div>
                    <button
                      type="button"
                      disabled={checkingSources}
                      onClick={runCheckSources}
                      className="px-3 py-1.5 rounded-xl bg-white/10 text-[11px] font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {checkingSources ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      Перевірити
                    </button>
                  </div>
                  {sourcesStatus.length > 0 && (
                    <div className="space-y-1.5">
                      {sourcesStatus.map((s) => (
                        <div
                          key={s.url}
                          className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/35 text-xs"
                        >
                          <span className="font-semibold text-white">{s.name || s.url}</span>
                          <span
                            className={`font-mono text-[11px] font-bold ${
                              s.online ? "text-emerald-400" : "text-rose-400"
                            }`}
                          >
                            {s.online ? `OK · ${s.latency_ms}ms` : s.status_message || "Offline"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {extraSections}
            </>
          )}

          {tab === "data" && (
            <div className="space-y-2.5">
              {syncController && (
                <MobileSyncSection syncController={syncController} onFlash={flash} />
              )}

              {onClearHistory && (
                <ActionRow
                  icon={<Trash2 className="w-4 h-4 text-rose-400" />}
                  title="Очистити історію переглядів"
                  subtitle="Скине блок «Продовжити перегляд» та прогрес серій"
                  onClick={() => {
                    onClearHistory();
                    flash("Історію переглядів очищено");
                  }}
                />
              )}

              <ActionRow
                icon={<Trash2 className="w-4 h-4 text-rose-400" />}
                title="Очистити історію пошуку"
                subtitle="Видалить усі збережені пошукові запити"
                onClick={() => {
                  try {
                    localStorage.removeItem(mobileStorageKey("search_history"));
                  } catch {}
                  flash("Історію пошуку очищено");
                }}
              />

              <ActionRow
                icon={<Trash2 className="w-4 h-4 text-amber-400" />}
                title="Очистити офлайн-кеш"
                subtitle="Видалить усі завантажені відео з пристрою"
                onClick={() => {
                  clearAllDownloads();
                  flash("Офлайн-кеш очищено");
                }}
              />
            </div>
          )}

          {tab === "about" && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-lg font-black text-white">
                      {cfg.brandTitle}
                    </div>
                    <div className="text-xs text-zinc-400">
                      Версія {cfg.appVersion} · Автор: {cfg.author}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                    GPL-3.0
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed pt-1">
                  Клієнт із відкритим кодом для Android (телефони й планшети). Додаток не зберігає і не поширює контент — усі дані завантажуються напряму з публічних вебджерел.
                </p>
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => mobilePlatform.app.openUrl(`https://github.com/${cfg.githubRepo}`)}
                    className="flex-1 py-2.5 rounded-xl bg-white/10 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    GitHub
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      mobilePlatform.app.openUrl(
                        `https://github.com/${cfg.githubRepo}/blob/main/LICENSE`
                      )
                    }
                    className="flex-1 py-2.5 rounded-xl bg-white/10 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    Ліцензія
                  </button>
                </div>
              </div>

              {/* OTA Update check */}
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-sm font-bold text-white">Оновлення (OTA)</div>
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={checkForUpdates}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {checkingUpdate ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    Перевірити
                  </button>
                </div>

                {updateMsg && <p className="text-xs text-zinc-300">{updateMsg}</p>}

                {updateInfo && (
                  <div className="p-3 rounded-xl bg-black/40 border border-rose-500/30 space-y-2.5">
                    <div className="text-xs font-bold text-white">
                      Доступна версія {updateInfo.version} ({updateInfo.tag})
                    </div>
                    {updateInfo.notes && (
                      <p className="text-[11px] text-zinc-400 whitespace-pre-wrap line-clamp-4">
                        {updateInfo.notes}
                      </p>
                    )}
                    {otaProgress?.status === "downloading" ? (
                      <div className="space-y-1">
                        <div className="text-[11px] text-rose-300 font-semibold">
                          Завантаження APK: {otaProgress.progress}%
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full bg-rose-500"
                            style={{ width: `${otaProgress.progress}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={otaProgress?.status === "installing"}
                        onClick={() => mobilePlatform.app.installUpdateApk(updateInfo.apkUrl)}
                        className="w-full py-2.5 rounded-xl bg-rose-600 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Download className="w-4 h-4" />
                        {otaProgress?.status === "installing"
                          ? "Встановлення..."
                          : "Завантажити і встановити APK"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ icon, title, subtitle, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="w-full p-4 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3 text-left cursor-pointer"
  >
    <div className="flex items-center gap-2.5 min-w-0">
      <span className="shrink-0">{icon}</span>
      <div className="min-w-0">
        <div className="text-sm font-bold text-white">{title}</div>
        <div className="text-[11px] text-zinc-400">{subtitle}</div>
      </div>
    </div>
    <span
      className={`w-10 h-6 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
        checked ? "bg-rose-500 justify-end" : "bg-zinc-700 justify-start"
      }`}
    >
      <span className="w-5 h-5 rounded-full bg-white" />
    </span>
  </button>
);

const ActionRow: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  onClick: () => void;
}> = ({ icon, title, subtitle, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full p-4 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center gap-3 text-left active:bg-white/10 cursor-pointer"
  >
    <span className="shrink-0">{icon}</span>
    <div className="min-w-0">
      <div className="text-sm font-bold text-white">{title}</div>
      <div className="text-[11px] text-zinc-400">{subtitle}</div>
    </div>
  </button>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  suffix?: string;
  onChange: (v: number) => void;
}> = ({ label, value, min, max, suffix = "", onChange }) => (
  <label className="block space-y-1">
    <div className="flex justify-between">
      <span>{label}</span>
      <span className="font-mono">
        {value}
        {suffix}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      value={value}
      onChange={(e) => onChange(Number((e.target as HTMLInputElement).value))}
      className="w-full accent-emerald-500"
    />
  </label>
);
