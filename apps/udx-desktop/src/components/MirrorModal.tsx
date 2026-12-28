import React, { useState, useEffect } from "react";
import {
  X,
  Server,
  RefreshCw,
  Check,
  Loader2,
  Shield,
  Film,
  Info,
  Sparkles,
  Volume2,
  Sliders,
  Monitor,
  Palette,
  Moon,
  Globe,
  Maximize2,
  Tv,
  LayoutGrid,
  FlaskConical,
  Smartphone,
  Gamepad2,
  Cloud,
  Copy,
} from "lucide-react";
import { desktopSync } from "../services/sync";
import { SyncSettingsPanel } from "./SyncSettingsPanel";
import type {
  AppSettings,
  DiscordRpcStatus,
  MirrorStatus,
  RemoteServerInfo,
} from "../types";
import { api } from "../services/api";
import { resolveAppVersion } from "../services/version";
import { cn } from "../lib/utils";
import type { WindowControlsMode } from "./WindowControls";
import { LabsSettingsPanel } from "./LabsSettingsPanel";
import { useLabsSettings, countActiveLabsFeatures } from "../services/labs";
import {
  getUiSoundsEnabled,
  setUiSoundsEnabled,
  playModalOpenSound,
  playHoverSound,
} from "../services/sound";
import {
  getAccentColor,
  setAccentColor,
  getBgTheme,
  setBgTheme,
  getDetailsCardStyle,
  setDetailsCardStyle,
  getLayoutMode,
  setLayoutMode,
  getOledCare,
  setOledCare,
  ACCENT_OPTIONS,
  type AccentColor,
  type BgTheme,
  type DetailsCardStyle,
  type LayoutMode,
} from "../services/theme";

type SettingsTabId = "appearance" | "playback" | "labs" | "network" | "sync" | "about";

interface MirrorModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: SettingsTabId;
  onCheckUpdates?: () => Promise<boolean> | boolean | void;
  onSettingsChanged?: (settings: AppSettings) => void;
}

const PROVIDERS = [
  {
    url: "https://uaserials.com",
    name: "UASerials",
    host: "uaserials.com",
    description: "Фільми, серіали, мультфільми та аніме",
  },
  {
    url: "https://eneyida.tv",
    name: "Eneyida",
    host: "eneyida.tv",
    description: "Фільми, серіали, мультфільми та аніме",
  },
  {
    url: "https://uafix.net",
    name: "UAFLIX",
    host: "uafix.net",
    description: "Фільми, серіали, мультфільми та аніме",
  },
  {
    url: "https://anitube.in.ua",
    name: "AniTube",
    host: "anitube.in.ua",
    description: "Аніме з українською озвучкою та субтитрами",
  },
] as const;

export const MirrorModal: React.FC<MirrorModalProps> = ({
  isOpen,
  onClose,
  initialTab = "appearance",
  onCheckUpdates,
  onSettingsChanged,
}) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [activeModalTab, setActiveModalTab] = useState<SettingsTabId>(initialTab);
  const labsState = useLabsSettings();
  const activeLabsCount = countActiveLabsFeatures(labsState);
  const [preferredQuality, setPreferredQuality] = useState<string>("720p");
  const [preferredTranslator, setPreferredTranslator] = useState<string>("");
  const [proxyInput, setProxyInput] = useState("");
  const [testingStatus, setTestingStatus] = useState<Record<string, MirrorStatus>>({});
  const [testing, setTesting] = useState(false);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [updateCheckResult, setUpdateCheckResult] = useState<string | null>(null);
  const [appVersion, setAppVersion] = useState<string>(__APP_VERSION__);

  useEffect(() => {
    let mounted = true;
    resolveAppVersion().then((version) => {
      if (mounted) setAppVersion(version);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const handleManualUpdateCheck = async () => {
    setIsCheckingUpdates(true);
    setUpdateCheckResult(null);
    try {
      if (onCheckUpdates) {
        const found = await onCheckUpdates();
        if (found) {
          setUpdateCheckResult("Знайдено оновлення! Відкрито вікно встановлення.");
        } else {
          setUpdateCheckResult(`У вас встановлено найновішу версію (v${appVersion})`);
        }
      }
    } catch {
      setUpdateCheckResult("Не вдалося перевірити оновлення");
    } finally {
      setIsCheckingUpdates(false);
    }
  };
  const [savingProxy, setSavingProxy] = useState(false);

  // Appearance & Sound Settings

  const [autoplayNext, setAutoplayNext] = useState<boolean>(() => {
    try {
      return (localStorage.getItem("udx_autoplay_next") ?? localStorage.getItem("rdx_autoplay_next")) !== "false";
    } catch {
      return true;
    }
  });
  const [startFullscreen, setStartFullscreen] = useState<boolean>(() => {
    try {
      return (localStorage.getItem("udx_start_fullscreen") ?? localStorage.getItem("rdx_start_fullscreen")) === "true";
    } catch {
      return false;
    }
  });
  const [discordRpc, setDiscordRpc] = useState<boolean>(false);
  const [discordStatus, setDiscordStatus] = useState<DiscordRpcStatus | null>(null);
  const [remoteEnabled, setRemoteEnabled] = useState<boolean>(false);
  const [remoteInfo, setRemoteInfo] = useState<RemoteServerInfo | null>(null);
  const [remoteCopied, setRemoteCopied] = useState<boolean>(false);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [startupSound, setStartupSound] = useState<boolean>(() => {
    try {
      return (localStorage.getItem("udx_startup_sound") ?? localStorage.getItem("rdx_startup_sound")) !== "false";
    } catch {
      return true;
    }
  });
  const [uiSounds, setUiSounds] = useState<boolean>(() => {
    return getUiSoundsEnabled();
  });
  const [accentColor, setAccentColorState] = useState<AccentColor>(() => getAccentColor());
  const [bgTheme, setBgThemeState] = useState<BgTheme>(() => getBgTheme());
  const [oledCare, setOledCareState] = useState<boolean>(() => getOledCare());
  const [detailsCardStyle, setDetailsCardStyleState] = useState<DetailsCardStyle>(() => getDetailsCardStyle());
  const [layoutMode, setLayoutModeState] = useState<LayoutMode>(() => getLayoutMode());
  const [windowControlsMode, setWindowControlsMode] = useState<WindowControlsMode>(() => {
    try {
      const saved = localStorage.getItem("udx_window_controls") ?? localStorage.getItem("rdx_window_controls");
      if (saved === "always" || saved === "never" || saved === "auto") return saved;
    } catch {}
    return "auto";
  });

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) {
      setActiveModalTab(initialTab);
      loadSettings();

      // Lock background document scrolling while modal is open
      const prevBodyOverflow = document.body.style.overflow;
      const prevHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";

      return () => {
        document.body.style.overflow = prevBodyOverflow;
        document.documentElement.style.overflow = prevHtmlOverflow;
      };
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (isOpen && activeModalTab === "network" && !testing && Object.keys(testingStatus).length === 0) {
      probeSources();
    }
  }, [isOpen, activeModalTab]);

  const loadSettings = async () => {
    try {
      const s = await api.getSettings();
      setSettings(s);
      setProxyInput(s.proxy_url || "");
      const rawQ = s.preferred_quality || "720p";
      setPreferredQuality(rawQ.toLowerCase().includes("ultra") ? "1080p" : rawQ);
      setPreferredTranslator(s.preferred_translator || "");
      setDiscordRpc(Boolean(s.discord_rpc));
      api.getDiscordRpcStatus().then(setDiscordStatus).catch(() => {});
      if (s.startup_sound !== undefined) {
        setStartupSound(s.startup_sound);
      }
      const isAutoNext = s.autoplay_next !== false;
      setAutoplayNext(isAutoNext);
      const isStartFs = Boolean(s.start_fullscreen);
      setStartFullscreen(isStartFs);
      setRemoteEnabled(Boolean(s.remote_enabled));
      api.getRemoteInfo().then(setRemoteInfo).catch(() => {});
      try {
        localStorage.setItem("udx_autoplay_next", String(isAutoNext));
        localStorage.setItem("udx_start_fullscreen", String(isStartFs));
      } catch {}
    } catch (err) {
      console.error("Failed to load settings:", err);
    }
  };

  const probeSources = async () => {
    setTesting(true);
    try {
      const urls = PROVIDERS.map((p) => p.url);
      const statuses = await api.checkAllMirrors(urls);
      const map: Record<string, MirrorStatus> = {};
      for (const st of statuses) {
        map[st.mirror_url] = st;
      }
      setTestingStatus((prev) => ({ ...prev, ...map }));
    } catch (err) {
      console.error("Parallel source check failed:", err);
    } finally {
      setTesting(false);
    }
  };

  const testMirror = async (url: string) => {
    try {
      const status = await api.checkMirrorStatus(url);
      setTestingStatus((prev) => ({ ...prev, [url]: status }));
      return status;
    } catch (err) {
      console.error("Test source failed:", err);
      return null;
    }
  };

  const handleTestAll = async () => {
    await probeSources();
  };

  const handleSaveProxy = async () => {
    if (!settings) return;
    setSavingProxy(true);
    const updatedSettings: AppSettings = {
      ...settings,
      proxy_url: proxyInput.trim(),
    };
    try {
      await api.updateSettings(updatedSettings);
      setSettings(updatedSettings);
    } catch (err) {
      console.error("Failed to save proxy:", err);
    } finally {
      setSavingProxy(false);
    }
  };

  const handleSelectDefaultQuality = async (q: string) => {
    if (!settings) return;
    setPreferredQuality(q);
    try {
      localStorage.setItem("udx_preferred_quality", q);
    } catch {}
    const updatedSettings: AppSettings = { ...settings, preferred_quality: q };
    setSettings(updatedSettings);
    onSettingsChanged?.(updatedSettings);
    await api.updateSettings(updatedSettings).catch(console.warn);
  };

  const handleSaveTranslator = async (t: string) => {
    if (!settings) return;
    setPreferredTranslator(t);
    const updatedSettings: AppSettings = { ...settings, preferred_translator: t.trim() };
    setSettings(updatedSettings);
    onSettingsChanged?.(updatedSettings);
    await api.updateSettings(updatedSettings).catch(console.warn);
  };

  const handleToggleStartupSound = async (enabled: boolean) => {
    setStartupSound(enabled);
    try {
      localStorage.setItem("udx_startup_sound", enabled ? "true" : "false");
    } catch {}
    if (settings) {
      const updatedSettings: AppSettings = { ...settings, startup_sound: enabled };
      setSettings(updatedSettings);
      onSettingsChanged?.(updatedSettings);
      await api.updateSettings(updatedSettings).catch(console.warn);
    }
  };

  const handleToggleAutoplayNext = async (enabled: boolean) => {
    setAutoplayNext(enabled);
    try {
      localStorage.setItem("udx_autoplay_next", String(enabled));
    } catch {}
    if (settings) {
      const updatedSettings: AppSettings = { ...settings, autoplay_next: enabled };
      setSettings(updatedSettings);
      onSettingsChanged?.(updatedSettings);
      await api.updateSettings(updatedSettings).catch(console.warn);
    }
  };

  const handleToggleStartFullscreen = async (enabled: boolean) => {
    setStartFullscreen(enabled);
    try {
      localStorage.setItem("udx_start_fullscreen", String(enabled));
    } catch {}
    if (settings) {
      const updatedSettings: AppSettings = { ...settings, start_fullscreen: enabled };
      setSettings(updatedSettings);
      onSettingsChanged?.(updatedSettings);
      await api.updateSettings(updatedSettings).catch(console.warn);
    }
  };

  const handleToggleUiSounds = (enabled: boolean) => {
    setUiSounds(enabled);
    setUiSoundsEnabled(enabled);
    if (enabled) {
      playModalOpenSound();
    }
  };

  const handleSelectAccent = (color: AccentColor) => {
    setAccentColorState(color);
    setAccentColor(color);
    playHoverSound();
  };

  const handleSelectBgTheme = (theme: BgTheme) => {
    setBgThemeState(theme);
    setBgTheme(theme);
    playHoverSound();
  };

  const handleSelectDetailsStyle = (style: DetailsCardStyle) => {
    setDetailsCardStyleState(style);
    setDetailsCardStyle(style);
    playHoverSound();
  };

  const handleSelectLayoutMode = (mode: LayoutMode) => {
    setLayoutModeState(mode);
    setLayoutMode(mode);
    playHoverSound();
  };

  const handleSelectWindowControlsMode = (mode: WindowControlsMode) => {
    setWindowControlsMode(mode);
    try {
      localStorage.setItem("udx_window_controls", mode);
    } catch {}
    window.dispatchEvent(new Event("udx:window-controls-changed"));
    playHoverSound();
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      onWheel={(e) => e.stopPropagation()}
      data-modal-open="true"
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3 sm:p-6 overflow-hidden select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl bg-[var(--bg-surface,#161720)] border border-[var(--border-subtle,rgba(255,255,255,0.1))] rounded-3xl shadow-2xl shadow-black/90 overflow-hidden flex flex-col max-h-[88vh] transition-colors duration-250"
      >
        {/* Obsidian Glass Header */}
        <div className="flex items-center justify-between px-6 py-4.5 border-b border-[var(--border-subtle,rgba(255,255,255,0.08))] bg-[var(--bg-elevated,#1e1f2b)]/80 transition-colors duration-250">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-rose-600 to-rose-950 border border-rose-500/30 flex items-center justify-center text-white shadow-lg shadow-rose-950/50 flex-shrink-0">
              <span className="font-black text-sm tracking-tighter">UDX</span>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-black text-white tracking-tight flex items-baseline">
                  Налаштування UDX<span className="text-rose-500 text-lg leading-none">.</span>
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white/5 border border-white/10 text-zinc-400">
                  v{appVersion}
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Вигляд, звук, відтворення, лабораторія та джерела контенту
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2.5 rounded-full bg-white/5 hover:bg-white/12 text-zinc-400 hover:text-white transition-all cursor-pointer border border-white/5 hover:border-white/15"
            title="Закрити налаштування (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Column TV Layout: Sidebar + Main Content */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Left Navigation Rail */}
          <div className="w-full md:w-60 border-b md:border-b-0 md:border-r border-[var(--border-subtle,rgba(255,255,255,0.08))] bg-[var(--bg-base,#101116)]/70 p-3 space-y-1.5 flex-shrink-0 flex md:flex-col overflow-x-auto md:overflow-x-visible transition-colors duration-250">
            {/* Tab 1: Appearance & Sound */}
            <button
              onClick={() => setActiveModalTab("appearance")}
              className={cn(
                "w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-all cursor-pointer flex-shrink-0",
                activeModalTab === "appearance"
                  ? "bg-rose-600/15 text-white border-l-2 border-rose-500 shadow-inner font-bold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 font-medium"
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-colors",
                  activeModalTab === "appearance"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-white/5 text-zinc-400"
                )}
              >
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="hidden md:block">
                <div className="text-xs font-bold leading-tight">Вигляд та Звук</div>
                <div className="text-[10px] text-zinc-500 font-normal mt-0.5">Теми, кольори, звуки</div>
              </div>
              <span className="md:hidden text-xs font-bold">Вигляд</span>
            </button>

            {/* Tab 2: Playback */}
            <button
              onClick={() => setActiveModalTab("playback")}
              className={cn(
                "w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-all cursor-pointer flex-shrink-0",
                activeModalTab === "playback"
                  ? "bg-rose-600/15 text-white border-l-2 border-rose-500 shadow-inner font-bold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 font-medium"
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-colors",
                  activeModalTab === "playback"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-white/5 text-zinc-400"
                )}
              >
                <Film className="w-4 h-4" />
              </div>
              <div className="hidden md:block">
                <div className="text-xs font-bold leading-tight">Відтворення</div>
                <div className="text-[10px] text-zinc-500 font-normal mt-0.5">Якість, озвучка, пульт</div>
              </div>
              <span className="md:hidden text-xs font-bold">Відтворення</span>
            </button>

            {/* Tab 3: UDX Labs (Experimental) */}
            <button
              onClick={() => setActiveModalTab("labs")}
              className={cn(
                "w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-all cursor-pointer flex-shrink-0",
                activeModalTab === "labs"
                  ? "bg-rose-600/15 text-white border-l-2 border-rose-500 shadow-inner font-bold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 font-medium"
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-colors relative",
                  activeModalTab === "labs"
                    ? "bg-rose-500/20 text-rose-400"
                    : labsState.isActive
                    ? "bg-emerald-500/15 text-emerald-400"
                    : "bg-white/5 text-zinc-400"
                )}
              >
                <FlaskConical className="w-4 h-4" />
                {labsState.isActive && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-zinc-950" />
                )}
              </div>
              <div className="hidden md:block min-w-0">
                <div className="text-xs font-bold leading-tight flex items-center gap-1.5">
                  <span>Лабораторія</span>
                  {labsState.isActive && (
                    <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono">
                      {activeLabsCount}
                    </span>
                  )}
                </div>
                <div className="text-[10px] text-zinc-500 font-normal mt-0.5 truncate">
                  Frame Boost, Upscale, Ambilight
                </div>
              </div>
              <span className="md:hidden text-xs font-bold">Labs</span>
            </button>

            {/* Tab 4: Sources & Network */}
            <button
              onClick={() => setActiveModalTab("network")}
              className={cn(
                "w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-all cursor-pointer flex-shrink-0",
                activeModalTab === "network"
                  ? "bg-rose-600/15 text-white border-l-2 border-rose-500 shadow-inner font-bold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 font-medium"
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-colors",
                  activeModalTab === "network"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-white/5 text-zinc-400"
                )}
              >
                <Server className="w-4 h-4" />
              </div>
              <div className="hidden md:block">
                <div className="text-xs font-bold leading-tight">Джерела та мережа</div>
                <div className="text-[10px] text-zinc-500 font-normal mt-0.5">4 джерела, проксі</div>
              </div>
              <span className="md:hidden text-xs font-bold">Джерела</span>
            </button>

            {/* Tab: Sync */}
            <button
              onClick={() => setActiveModalTab("sync")}
              className={cn(
                "w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-all cursor-pointer flex-shrink-0",
                activeModalTab === "sync"
                  ? "bg-rose-600/15 text-white border-l-2 border-rose-500 shadow-inner font-bold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 font-medium"
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-colors",
                  activeModalTab === "sync"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-white/5 text-zinc-400"
                )}
              >
                <Cloud className="w-4 h-4" />
              </div>
              <div className="hidden md:block">
                <div className="text-xs font-bold leading-tight">Синхронізація</div>
                <div className="text-[10px] text-zinc-500 font-normal mt-0.5">QR, код, E2E</div>
              </div>
              <span className="md:hidden text-xs font-bold">Синк</span>
            </button>

            {/* Tab 5: About & Shortcuts */}
            <button
              onClick={() => setActiveModalTab("about")}
              className={cn(
                "w-full flex items-center gap-3 px-3.5 py-3 rounded-2xl text-left transition-all cursor-pointer flex-shrink-0",
                activeModalTab === "about"
                  ? "bg-rose-600/15 text-white border-l-2 border-rose-500 shadow-inner font-bold"
                  : "text-zinc-400 hover:text-zinc-200 hover:bg-white/5 font-medium"
              )}
            >
              <div
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-colors",
                  activeModalTab === "about"
                    ? "bg-rose-500/20 text-rose-400"
                    : "bg-white/5 text-zinc-400"
                )}
              >
                <Info className="w-4 h-4" />
              </div>
              <div className="hidden md:block">
                <div className="text-xs font-bold leading-tight">Про програму</div>
                <div className="text-[10px] text-zinc-500 font-normal mt-0.5">Гарячі клавіші • justgl</div>
              </div>
              <span className="md:hidden text-xs font-bold">Про нас</span>
            </button>
          </div>

          {/* Right Content Pane */}
          <div className="flex-1 p-5 sm:p-6 overflow-y-auto space-y-6">
            {/* ================= TAB 1: SOURCES & NETWORK ================= */}
            {activeModalTab === "network" && (
              <div className="space-y-6">
                {/* Active Content Sources */}
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-bold text-white tracking-tight">
                        Активні джерела контенту
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                        Обидва джерела працюють на рівних у тандемі — каталоги, пошук і озвучки об'єднуються автоматично без дублів
                      </p>
                    </div>
                    <button
                      onClick={handleTestAll}
                      disabled={testing}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-zinc-200 hover:text-white border border-white/10 transition-colors font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw className={cn("w-3.5 h-3.5", testing && "animate-spin")} />
                      <span>{testing ? "Перевірка..." : "Перевірити"}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {PROVIDERS.map((provider) => {
                      const status = testingStatus[provider.url];

                      return (
                        <div
                          key={provider.url}
                          className="p-4 rounded-2xl border border-white/10 bg-zinc-900/55 transition-all flex flex-col justify-between gap-3.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "w-2.5 h-2.5 rounded-full shrink-0",
                                    status?.online
                                      ? "bg-emerald-400 shadow-sm shadow-emerald-400/60"
                                      : status
                                      ? "bg-rose-500 shadow-sm shadow-rose-500/60"
                                      : testing
                                      ? "bg-zinc-500 animate-pulse"
                                      : "bg-zinc-600"
                                  )}
                                />
                                <span className="text-sm font-black text-white tracking-tight">
                                  {provider.name}
                                </span>
                                {status?.online && status.doh_bypass && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 text-[10px] font-semibold">
                                    DoH
                                  </span>
                                )}
                              </div>
                              <div className="text-xs font-mono text-zinc-400 mt-0.5 truncate">
                                {provider.host}
                              </div>
                              <p className="text-[11px] text-zinc-500 mt-1.5">
                                {provider.description}
                              </p>
                            </div>

                            <button
                              onClick={() => testMirror(provider.url)}
                              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                              title="Оновити пінґ"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/5">
                            <div className="flex items-center gap-2 text-xs">
                              {status ? (
                                status.online ? (
                                  <>
                                    <span className="text-emerald-400 font-semibold">Онлайн</span>
                                    <span
                                      className={cn(
                                        "font-mono font-bold",
                                        status.latency_ms < 350
                                          ? "text-emerald-400"
                                          : status.latency_ms < 700
                                          ? "text-amber-400"
                                          : "text-rose-400"
                                      )}
                                    >
                                      {status.latency_ms} мс
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-rose-400 font-semibold">Офлайн</span>
                                )
                              ) : (
                                <span className="text-zinc-500 font-mono">
                                  {testing ? "Перевірка..." : "—"}
                                </span>
                              )}
                            </div>

                            <span
                              className={cn(
                                "px-2 py-0.5 rounded-md border text-[10px] font-bold",
                                status?.online
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                  : "bg-white/5 text-zinc-400 border-white/10"
                              )}
                            >
                              Активний в тандемі
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Proxy Settings Card */}
                <div className="p-4 rounded-2xl bg-zinc-900/40 border border-white/8 space-y-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-zinc-400" />
                      <h3 className="text-xs font-bold text-zinc-200 uppercase tracking-wider">
                        HTTP / SOCKS5 Проксі-сервер (Опціонально)
                      </h3>
                    </div>
                    <p className="text-[11px] text-zinc-500 mt-1">
                      Використовуйте лише якщо провайдер обмежує доступ до сайтів
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={proxyInput}
                      onChange={(e) => setProxyInput(e.target.value)}
                      placeholder="socks5://127.0.0.1:9050 або http://user:pass@host:port"
                      className="flex-1 px-4 py-2 rounded-xl bg-zinc-950 border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-rose-500"
                    />
                    <button
                      onClick={handleSaveProxy}
                      disabled={savingProxy}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {savingProxy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      <span>Зберегти</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ================= TAB 2: PLAYBACK ================= */}
            {activeModalTab === "playback" && (
              <div className="space-y-6">
                {/* Default Video Quality */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/50 border border-white/8 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                      <Film className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Бажана якість відео за замовчуванням</h4>
                      <p className="text-xs text-zinc-400">
                        UDX автоматично обиратиме цю роздільну здатність при старті фільму чи серії
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                    {[
                      { key: "1080p", label: "1080p" },
                      { key: "720p", label: "720p" },
                      { key: "480p", label: "480p" },
                      { key: "360p", label: "360p" },
                    ].map((q) => {
                      const isSelected = preferredQuality === q.key;
                      return (
                        <button
                          key={q.key}
                          onClick={() => handleSelectDefaultQuality(q.key)}
                          className={cn(
                            "flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer border",
                            isSelected
                              ? "bg-rose-600 border-rose-500 text-white shadow-lg shadow-rose-950/50"
                              : "bg-zinc-950/80 border-white/5 text-zinc-300 hover:bg-zinc-900 hover:border-white/15"
                          )}
                        >
                          <span>{q.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Priority Voiceover / Translator */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/50 border border-white/8 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                      <Sliders className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Пріоритетна озвучка</h4>
                      <p className="text-xs text-zinc-400">
                        Плеєр спробує автоматично обрати цю озвучку, якщо її назва збігається
                      </p>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={preferredTranslator}
                    onChange={(e) => handleSaveTranslator(e.target.value)}
                    placeholder="Наприклад: Український, Eneyida, UASerials"
                    className="w-full px-4 py-2.5 rounded-xl bg-zinc-950 border border-white/10 text-white placeholder-zinc-500 text-xs focus:outline-none focus:border-rose-500"
                  />

                  {/* Suggestion Chips */}
                  <div className="flex items-center gap-2 flex-wrap text-xs pt-1">
                    <span className="text-zinc-500 text-[11px]">Швидкі пресети:</span>
                    {["Український", "Оригінал"].map((preset) => (
                      <button
                        key={preset}
                        onClick={() => handleSaveTranslator(preset)}
                        className={cn(
                          "px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-all cursor-pointer",
                          preferredTranslator === preset
                            ? "bg-rose-600/30 border-rose-500/50 text-rose-300"
                            : "bg-white/5 border-white/10 text-zinc-400 hover:text-white"
                        )}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Autoplay Next Episode */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/50 border border-white/8 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Автоматичний перехід на наступну серію</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Показувати зворотний відлік за 15 секунд до кінця та автоматично вмикати наступну серію або новий сезон
                        </p>
                      </div>
                    </div>

                    {/* Interactive Toggle Switch */}
                    <label
                      role="switch"
                      aria-checked={autoplayNext}
                      data-testid="autoplay-next-toggle"
                      className="relative inline-flex items-center cursor-pointer flex-shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={autoplayNext}
                        onChange={(e) => handleToggleAutoplayNext(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>
                </div>

                {/* Auto-Fullscreen on Player Launch */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/50 border border-white/8 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                        <Maximize2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Відкривати плеєр на весь екран</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Автоматично розгортати плеєр у повноекранний режим без рамок при запуску фільму чи серіалу
                        </p>
                      </div>
                    </div>

                    <label
                      role="switch"
                      aria-checked={startFullscreen}
                      data-testid="start-fullscreen-toggle"
                      className="relative inline-flex items-center cursor-pointer flex-shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={startFullscreen}
                        onChange={(e) => handleToggleStartFullscreen(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>
                </div>

                {/* Discord Rich Presence Card */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/50 border border-white/10 space-y-3 transition-colors duration-250">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400 flex-shrink-0 mt-0.5">
                        <Gamepad2 className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-white">Discord Rich Presence</h4>
                          {discordRpc && discordStatus && (
                            <span
                              className={cn(
                                "px-1.5 py-0.5 rounded text-[10px] font-bold border",
                                discordStatus.connected
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                                  : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                              )}
                            >
                              {discordStatus.connected ? "Підключено" : "Очікування"}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Показує у статусі Discord поточний фільм/серію, логотип UDX та прогрес перегляду (за замовчуванням вимкнено)
                        </p>
                      </div>
                    </div>

                    <label
                      role="switch"
                      aria-checked={discordRpc}
                      className="relative inline-flex items-center cursor-pointer flex-shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={discordRpc}
                        onChange={async (e) => {
                          const enabled = e.target.checked;
                          setDiscordRpc(enabled);
                          playHoverSound();
                          if (settings) {
                            const updated: AppSettings = {
                              ...settings,
                              discord_rpc: enabled,
                            };
                            setSettings(updated);
                            await api.updateSettings(updated).catch(() => {});
                            if (!enabled) {
                              await api.clearDiscordPresence();
                            }
                            const st = await api.getDiscordRpcStatus();
                            setDiscordStatus(st);
                          }
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>

                  {discordRpc && discordStatus && !discordStatus.connected && (
                    <p className="text-[11px] text-amber-300/90 pt-1">
                      {discordStatus.message}
                    </p>
                  )}
                </div>

                {/* Wi-Fi Phone Remote Control via QR Code (Default OFF) */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] space-y-3.5 transition-colors duration-250">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center text-emerald-400 flex-shrink-0 mt-0.5">
                        <Smartphone className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-white">Wi-Fi Пульт з телефона (QR-код)</h4>
                          {remoteInfo?.running && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                              Активний
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Керуйте плеєром із браузера смартфона в домашній Wi-Fi мережі (пауза, перемотка, гучність, серії, еквалайзер)
                        </p>
                      </div>
                    </div>

                    <label
                      role="switch"
                      aria-checked={remoteEnabled}
                      className="relative inline-flex items-center cursor-pointer flex-shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={remoteEnabled}
                        onChange={async (e) => {
                          const enabled = e.target.checked;
                          setRemoteEnabled(enabled);
                          setRemoteError(null);
                          playHoverSound();
                          try {
                            const info = await api.setRemoteEnabled(enabled);
                            setRemoteInfo(info);
                            if (settings) {
                              setSettings({ ...settings, remote_enabled: enabled });
                            }
                          } catch (err) {
                            setRemoteError(String(err));
                            setRemoteEnabled(false);
                          }
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>

                  {remoteError && (
                    <div className="text-xs text-rose-400 bg-rose-950/40 border border-rose-500/30 rounded-xl px-3 py-2">
                      {remoteError}
                    </div>
                  )}

                  {remoteEnabled && remoteInfo?.running && (
                    <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row items-center gap-4">
                      {remoteInfo.qr_svg && (
                        <div
                          className="w-32 h-32 rounded-2xl bg-white p-2 shadow-xl flex-shrink-0 overflow-hidden [&_svg]:w-full [&_svg]:h-full"
                          dangerouslySetInnerHTML={{ __html: remoteInfo.qr_svg }}
                        />
                      )}
                      <div className="flex-1 min-w-0 space-y-2 text-center sm:text-left">
                        <div className="text-xs font-semibold text-white">
                          Наведіть камеру телефона на QR-код або відкрийте адресу:
                        </div>
                        <div className="flex items-center gap-2 justify-center sm:justify-start">
                          <code className="px-2.5 py-1.5 rounded-xl bg-zinc-950/90 border border-white/10 text-emerald-300 font-mono text-xs select-all">
                            {remoteInfo.url}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard?.writeText(remoteInfo.url).catch(() => {});
                              setRemoteCopied(true);
                              setTimeout(() => setRemoteCopied(false), 1800);
                            }}
                            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 hover:text-white cursor-pointer transition-colors"
                            title="Скопіювати адресу"
                          >
                            {remoteCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          Телефон і ПК мають бути в одній Wi-Fi мережі. Коли перемикач вимкнено — сервер повністю зупиняється.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

              </div>
            )}

            {/* ================= TAB 3: APPEARANCE & SOUND (NEW) ================= */}
            {activeModalTab === "appearance" && (
              <div className="space-y-6">
                {/* Accent Color Palette Selector Card */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] space-y-3.5 transition-colors duration-250">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0 mt-0.5">
                        <Palette className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Колірний акцент інтерфейсу</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Персоналізуйте відтінок кнопок, неонового підсвічування та активних елементів
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Horizontal row of circular color swatches */}
                  <div className="pt-1">
                    <div className="flex items-center gap-3.5 flex-wrap">
                      {ACCENT_OPTIONS.map((opt) => {
                        const isSelected = accentColor === opt.id;
                        return (
                          <button
                            key={opt.id}
                            onClick={() => handleSelectAccent(opt.id)}
                            className={cn(
                              "group relative w-10 h-10 rounded-full flex items-center justify-center transition-all cursor-pointer",
                              "hover:scale-110 active:scale-95 focus:outline-none",
                              isSelected
                                ? "ring-2 ring-white ring-offset-2 ring-offset-[#09090b] shadow-lg scale-105"
                                : "opacity-80 hover:opacity-100 ring-1 ring-white/20"
                            )}
                            style={{
                              backgroundColor: opt.hex,
                              boxShadow: isSelected ? `0 0 16px ${opt.hex}80` : undefined,
                            }}
                            title={opt.name}
                          >
                            {isSelected && (
                              <Check className="w-4 h-4 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)] stroke-[3]" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex items-center gap-2 text-xs">
                      <span className="font-semibold text-white">
                        {ACCENT_OPTIONS.find((o) => o.id === accentColor)?.name}:
                      </span>
                      <span className="text-zinc-400 text-[11px]">
                        {ACCENT_OPTIONS.find((o) => o.id === accentColor)?.tagline}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Background Depth: True OLED vs Graphite */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] space-y-3.5 transition-colors duration-250">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0 mt-0.5">
                        <Moon className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Глибина темної теми (Display Black Depth)</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Рівень чорного для максимального контрасту на вашому дисплеї
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      onClick={() => handleSelectBgTheme("oled")}
                      className={cn(
                        "flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        bgTheme === "oled"
                          ? "bg-zinc-800/90 border-rose-500 shadow-[0_0_14px_rgba(225,29,72,0.25)] ring-1 ring-rose-500"
                          : "bg-black/30 border-white/8 hover:bg-white/5 hover:border-white/15"
                      )}
                    >
                      <div className="w-8 h-8 rounded-lg bg-black border border-white/30 flex items-center justify-center flex-shrink-0 shadow-inner">
                        <div className="w-4 h-4 rounded-full bg-black ring-2 ring-white/50" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          True OLED Black
                          <span className="text-[10px] font-medium text-rose-400/90 bg-rose-500/10 px-1.5 py-0.2 rounded border border-rose-500/20">
                            Дефолт
                          </span>
                          {bgTheme === "oled" && <Check className="w-3.5 h-3.5 text-rose-400 stroke-[3] ml-auto" />}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          Абсолютний нуль пікселів (#000000)
                        </div>
                      </div>
                    </button>

                    <button
                      onClick={() => handleSelectBgTheme("obsidian")}
                      className={cn(
                        "flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        bgTheme === "obsidian"
                          ? "bg-zinc-800/90 border-rose-500 shadow-[0_0_14px_rgba(225,29,72,0.25)] ring-1 ring-rose-500"
                          : "bg-black/30 border-white/8 hover:bg-white/5 hover:border-white/15"
                      )}
                    >
                      <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-white/20 flex items-center justify-center flex-shrink-0 shadow-inner">
                        <div className="w-4 h-4 rounded-full bg-zinc-800 border border-zinc-600" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          Obsidian Dark
                          {bgTheme === "obsidian" && <Check className="w-3.5 h-3.5 text-rose-400 stroke-[3] ml-auto" />}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          М'який глибокий цинк (#09090b)
                        </div>
                      </div>
                    </button>
                  </div>

                  {/* OLED Care (Soft UI Text) */}
                  <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white flex items-center gap-2">
                        OLED Care (м'який текст)
                        <span className="text-[10px] font-medium text-zinc-400 bg-white/5 px-1.5 py-0.5 rounded border border-white/10">
                          82% білого
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                        Приглушує чисто-білий текст і субтитри проти ореолу/вигоряння на OLED. Постери та відео лишаються на 100% яскравості.
                      </p>
                    </div>
                    <label
                      role="switch"
                      aria-checked={oledCare}
                      className="relative inline-flex items-center cursor-pointer flex-shrink-0"
                    >
                      <input
                        type="checkbox"
                        checked={oledCare}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setOledCareState(next);
                          setOledCare(next);
                          playHoverSound();
                        }}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>
                </div>

                {/* Interface Layout Mode: Desktop (Top Bar) vs TV2 (Side Rail) */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] space-y-3.5 transition-colors duration-250">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0 mt-0.5">
                        <LayoutGrid className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Макет інтерфейсу</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Оберіть класичне верхнє меню або бокову панель у стилі TV2
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      onClick={() => handleSelectLayoutMode("desktop")}
                      className={cn(
                        "flex flex-col gap-2.5 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        layoutMode === "desktop"
                          ? "bg-zinc-800/90 border-rose-500 shadow-[0_0_14px_rgba(225,29,72,0.25)] ring-1 ring-rose-500"
                          : "bg-black/30 border-white/8 hover:bg-white/5 hover:border-white/15"
                      )}
                    >
                      <div className="h-12 w-full rounded-lg bg-zinc-950 border border-white/10 p-1.5 flex flex-col gap-1 overflow-hidden">
                        <div className="h-1.5 w-full rounded-sm bg-rose-500/50" />
                        <div className="h-4 rounded-sm bg-gradient-to-r from-white/15 to-white/5" />
                        <div className="flex-1 grid grid-cols-4 gap-1">
                          <div className="rounded-sm bg-white/12" />
                          <div className="rounded-sm bg-white/12" />
                          <div className="rounded-sm bg-white/12" />
                          <div className="rounded-sm bg-white/12" />
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          Desktop (Верхнє меню)
                          <span className="text-[10px] font-medium text-rose-400/90 bg-rose-500/10 px-1.5 py-0.2 rounded border border-rose-500/20">
                            Дефолт
                          </span>
                          {layoutMode === "desktop" && <Check className="w-3.5 h-3.5 text-rose-400 stroke-[3] ml-auto" />}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                          Класичне верхнє меню та швидкі кнопки
                        </div>
                      </div>
                    </button>

                    <button
                      onClick={() => handleSelectLayoutMode("tv2")}
                      className={cn(
                        "flex flex-col gap-2.5 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        layoutMode === "tv2"
                          ? "bg-zinc-800/90 border-rose-500 shadow-[0_0_14px_rgba(225,29,72,0.25)] ring-1 ring-rose-500"
                          : "bg-black/30 border-white/8 hover:bg-white/5 hover:border-white/15"
                      )}
                    >
                      <div className="h-12 w-full rounded-lg bg-zinc-950 border border-white/10 p-1.5 flex gap-1.5 overflow-hidden">
                        <div className="w-3 rounded bg-rose-500/40 border border-rose-500/60 shrink-0" />
                        <div className="flex-1 flex flex-col gap-1">
                          <div className="h-1.5 w-3/4 rounded-sm bg-white/15" />
                          <div className="h-3.5 rounded-sm bg-gradient-to-r from-rose-500/35 to-white/5" />
                          <div className="flex-1 grid grid-cols-4 gap-1">
                            <div className="rounded-sm bg-rose-500/40" />
                            <div className="rounded-sm bg-white/12" />
                            <div className="rounded-sm bg-white/12" />
                            <div className="rounded-sm bg-white/12" />
                          </div>
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          TV2 (Бокова панель)
                          {layoutMode === "tv2" && <Check className="w-3.5 h-3.5 text-rose-400 stroke-[3] ml-auto" />}
                        </div>
                        <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                          Ліва панель, що розгортається при наведенні
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Details Card Style: Classic vs TV-style */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] space-y-3.5 transition-colors duration-250">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0 mt-0.5">
                        <Tv className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Стиль картки фільму</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Оберіть оформлення сторінки деталей фільму чи серіалу
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      onClick={() => handleSelectDetailsStyle("classic")}
                      className={cn(
                        "flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        detailsCardStyle === "classic"
                          ? "bg-zinc-800/90 border-rose-500 shadow-[0_0_14px_rgba(225,29,72,0.25)] ring-1 ring-rose-500"
                          : "bg-black/30 border-white/8 hover:bg-white/5 hover:border-white/15"
                      )}
                    >
                      <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-white/20 flex items-center justify-center flex-shrink-0 shadow-inner">
                        <div className="w-2.5 h-4 rounded-sm bg-rose-500/80 mr-0.5" />
                        <div className="w-2 h-2.5 rounded-sm bg-white/30" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          Класичний
                          <span className="text-[10px] font-medium text-rose-400/90 bg-rose-500/10 px-1.5 py-0.2 rounded border border-rose-500/20">
                            Дефолт
                          </span>
                          {detailsCardStyle === "classic" && <Check className="w-3.5 h-3.5 text-rose-400 stroke-[3] ml-auto" />}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          Постер зліва та компактний хедер
                        </div>
                      </div>
                    </button>

                    <button
                      onClick={() => handleSelectDetailsStyle("tv")}
                      className={cn(
                        "flex items-center gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        detailsCardStyle === "tv"
                          ? "bg-zinc-800/90 border-rose-500 shadow-[0_0_14px_rgba(225,29,72,0.25)] ring-1 ring-rose-500"
                          : "bg-black/30 border-white/8 hover:bg-white/5 hover:border-white/15"
                      )}
                    >
                      <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-black via-zinc-900 to-rose-900/60 border border-white/20 flex items-end p-1 flex-shrink-0 shadow-inner">
                        <div className="w-4 h-1.5 rounded-sm bg-white/60" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          TV-стиль
                          {detailsCardStyle === "tv" && <Check className="w-3.5 h-3.5 text-rose-400 stroke-[3] ml-auto" />}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          Повноекранний бекдроп та великий заголовок як у Smart TV
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Startup Sound Chime Card */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] transition-colors duration-250">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                        <Volume2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Звуковий сигнал заставки (UDX Chime)</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          Відтворювати фірмовий кінематографічний звук при запуску додатку
                        </p>
                      </div>
                    </div>

                    {/* Toggle Switch */}
                    <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
                      <input
                        type="checkbox"
                        checked={startupSound}
                        onChange={(e) => handleToggleStartupSound(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>
                </div>

                {/* System UI Feedback Sounds Card */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] transition-colors duration-250">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                        <Sliders className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Звуки інтерфейсу (TV UI Feedback)</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          М'який тактильний відгук при наведенні та відкритті карток
                        </p>
                      </div>
                    </div>

                    {/* Toggle Switch */}
                    <label className="relative inline-flex items-center cursor-pointer flex-shrink-0">
                      <input
                        type="checkbox"
                        checked={uiSounds}
                        onChange={(e) => handleToggleUiSounds(e.target.checked)}
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-zinc-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-zinc-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-rose-600"></div>
                    </label>
                  </div>
                </div>

                {/* Window Controls Visibility */}
                <div className="p-4.5 rounded-2xl bg-[var(--bg-elevated,#1e1f2b)]/60 border border-[var(--border-subtle,rgba(255,255,255,0.08))] space-y-3 transition-colors duration-250">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0 mt-0.5">
                        <Monitor className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-white">Кнопки керування вікном</h4>
                        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
                          У режимі «Авто» кнопки згортання/закриття автоматично ховаються на тайлінгових WM (Hyprland, Sway, i3)
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 p-1 rounded-xl bg-black/40 border border-white/10 flex-shrink-0 self-start sm:self-center">
                      {(
                        [
                          { id: "auto", label: "Авто" },
                          { id: "always", label: "Завжди" },
                          { id: "never", label: "Приховати" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => handleSelectWindowControlsMode(opt.id)}
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer",
                            windowControlsMode === opt.id
                              ? "bg-rose-600 text-white shadow-sm"
                              : "text-zinc-400 hover:text-white hover:bg-white/5"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ================= TAB 4: ABOUT & SHORTCUTS ================= */}
            {activeModalTab === "sync" && <SyncSettingsPanel engine={desktopSync.engine} />}

            {activeModalTab === "about" && (
              <div className="space-y-6">
                {/* Brand Banner Card */}
                <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 shadow-xl group">
                  <div className="relative aspect-[21/9] sm:aspect-[24/8] w-full overflow-hidden bg-black">
                    <img
                      src="/banner.jpg"
                      alt="UDX Banner"
                      className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition-transform duration-500 ease-out"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/40 to-transparent" />
                  </div>

                  <div className="p-5 relative -mt-12 sm:-mt-16 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-4">
                    <div>
                      <h3 className="text-2xl sm:text-3xl font-black tracking-tight text-white flex items-baseline">
                        UDX<span className="text-rose-500">.</span>
                        <span className="text-xs font-mono font-bold text-rose-400 bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 rounded-full ml-2.5">
                          v{appVersion}
                        </span>
                      </h3>
                      <p className="text-xs text-zinc-300 mt-1 max-w-lg leading-relaxed">
                        Преміальний десктопний клієнт для українського онлайн-кінотеатру (Eneyida + UASerials) з кінематографічним інтерфейсом Smart TV, апаратними шейдерами та офлайн-завантажувачем.
                      </p>
                      <div className="flex items-center gap-3 mt-3">
                        <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                          <span>Розробник:</span>
                          <span className="px-2 py-0.5 rounded-md bg-white/10 text-white font-mono text-xs font-bold border border-white/10">
                            justgl
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => api.openUrl("https://github.com/thecapibara/KFDX")}
                          className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 font-semibold text-xs border border-rose-500/30 transition-colors cursor-pointer"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          <span>GitHub Репозиторій</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* OTA Updates Card */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/60 border border-white/10 space-y-3">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 flex-shrink-0">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Оновлення програми (OTA)</h4>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Автоматична перевірка релізів та оновлення через GitHub
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap pt-0.5">
                    <button
                      onClick={handleManualUpdateCheck}
                      disabled={isCheckingUpdates}
                      className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 font-semibold text-xs border border-rose-500/30 transition-all cursor-pointer active:scale-95 disabled:opacity-50 shrink-0"
                    >
                      {isCheckingUpdates ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>{isCheckingUpdates ? "Перевірка..." : "Перевірити оновлення"}</span>
                    </button>

                    {updateCheckResult && (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-300 font-medium">
                        <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>{updateCheckResult}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Shortcuts Grid */}
                <div className="p-4.5 rounded-2xl bg-zinc-900/60 border border-white/10 space-y-3">
                  <h4 className="text-xs font-bold text-zinc-300 uppercase tracking-wider">
                    Гарячі клавіші плеєра
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Відтворення / Пауза</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        Space / K
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Перемотка назад / вперед</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        ← / → (±5с)
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Велика перемотка</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        Shift + ← / → (±30с)
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Гучність</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        ↑ / ↓ (±5%)
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Без звуку (Mute)</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        M
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Повний екран</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        F
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Повтор відрізка A–B</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        L
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Зробити скріншот кадру</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        S
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Статистика потоку</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        I
                      </kbd>
                    </div>
                    <div className="flex items-center justify-between p-2 rounded-lg bg-zinc-950 border border-white/5">
                      <span className="text-zinc-400">Швидкий пошук</span>
                      <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-zinc-200">
                        Ctrl + K
                      </kbd>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ================= TAB 4: UDX LABS (EXPERIMENTAL) ================= */}
            {activeModalTab === "labs" && <LabsSettingsPanel />}
          </div>
        </div>
      </div>
    </div>
  );
};
