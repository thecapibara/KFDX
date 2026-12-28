import React, { useState, useEffect } from "react";
import {
  X,
  Server,
  Check,
  Cloud,
  Film,
  Info,
  Volume2,
  Sliders,
  Palette,
  Moon,
  Play,
  RefreshCw,
  Shield,
  Loader2,
  Sparkles,
  ExternalLink,
} from "lucide-react";
import type { BaseAppSettings as AppSettings, SourceStatus } from "@kfdx/tv-core";
import {
  ACCENT_OPTIONS,
  LayoutModeSelector,
  TvSyncSection,
  UiScaleSelector,
  cn,
  focusFirstInScope,
  getAccentColor,
  getBgTheme,
  getOledCare,
  getUiSoundsEnabled,
  playButtonClickSound,
  setAccentColor,
  setBgTheme,
  setOledCare,
  setUiSoundsEnabled,
  useTvBack,
  type AccentColor,
  type BgTheme,
} from "@kfdx/tv-shell";
import { api } from "../services/api";

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const APP_VERSION = "0.2.0";

const SOURCES = [
  {
    name: "Eneyida",
    url: "https://eneyida.tv",
    desc: "Фільми, серіали, мультфільми та аніме",
  },
  {
    name: "UASerials",
    url: "https://uaserials.com",
    desc: "Серіали та фільми з українськими озвучками",
  },
  {
    name: "UAFLIX",
    url: "https://uafix.net",
    desc: "Фільми, серіали та мультфільми",
  },
  {
    name: "AniTube",
    url: "https://anitube.in.ua",
    desc: "Аніме-серіали та аніме-фільми",
  },
];

const QUALITY_OPTIONS = ["1080p", "720p", "480p", "360p"];

const TRANSLATOR_PRESETS = ["Український", "Оригінал"];

const TvSwitch: React.FC<{
  checked: boolean;
  onToggle: () => void;
  label: string;
  description: string;
  icon: React.ReactNode;
}> = ({ checked, onToggle, label, description, icon }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    data-tv-focusable
    onClick={() => {
      playButtonClickSound();
      onToggle();
    }}
    className="w-full flex items-center justify-between gap-6 p-5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-left transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500 focus:bg-white/[0.1]"
  >
    <div className="flex items-center gap-4 min-w-0">
      <div className="w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-400 shrink-0">
        {icon}
      </div>
      <div className="min-w-0">
        <div className="text-base font-bold text-white">{label}</div>
        <div className="text-sm text-zinc-400 mt-0.5 leading-snug">{description}</div>
      </div>
    </div>

    <div
      className={cn(
        "w-14 h-8 rounded-full p-1 transition-colors shrink-0 flex items-center",
        checked ? "bg-rose-600 justify-end" : "bg-zinc-700 justify-start"
      )}
    >
      <div className="w-6 h-6 rounded-full bg-white shadow-md" />
    </div>
  </button>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [activeTab, setActiveTab] = useState<
    "appearance" | "playback" | "sources" | "sync" | "about"
  >("appearance");
  const [preferredQuality, setPreferredQuality] = useState<string>("720p");
  const [preferredTranslator, setPreferredTranslator] = useState<string>("");
  const [autoplayNext, setAutoplayNext] = useState<boolean>(() => {
    try {
      return localStorage.getItem("udx_autoplay_next") !== "false";
    } catch {
      return true;
    }
  });
  const [startupSound, setStartupSound] = useState<boolean>(() => {
    try {
      return localStorage.getItem("udx_startup_sound") !== "false";
    } catch {
      return true;
    }
  });
  const [uiSounds, setUiSounds] = useState<boolean>(() => getUiSoundsEnabled());
  const [accentColor, setAccentColorState] = useState<AccentColor>(() => getAccentColor());
  const [bgTheme, setBgThemeState] = useState<BgTheme>(() => getBgTheme());
  const [oledCare, setOledCareState] = useState<boolean>(() => getOledCare());

  const [sourceStatus, setSourceStatus] = useState<Record<string, SourceStatus>>({});
  const [testing, setTesting] = useState(false);
  const [proxyInput, setProxyInput] = useState("");
  const [savingProxy, setSavingProxy] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<{ message: string; url?: string } | null>(null);

  useTvBack(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    api
      .getSettings()
      .then((s) => {
        setSettings(s);
        setProxyInput(s.proxy_url || "");
        setPreferredQuality(s.preferred_quality || "720p");
        setPreferredTranslator(s.preferred_translator || "");
        if (s.startup_sound !== undefined) setStartupSound(s.startup_sound);
        if (s.autoplay_next !== undefined) setAutoplayNext(s.autoplay_next);
      })
      .catch(() => {});

    const t = setTimeout(() => focusFirstInScope(), 60);
    return () => {
      clearTimeout(t);
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [isOpen]);

  const handleQualityChange = async (q: string) => {
    setPreferredQuality(q);
    try {
      localStorage.setItem("udx_preferred_quality", q);
    } catch {}
    if (settings) {
      const next = { ...settings, preferred_quality: q };
      setSettings(next);
      await api.updateSettings(next).catch(() => {});
    }
  };

  const handleTranslatorChange = async (t: string) => {
    setPreferredTranslator(t);
    try {
      localStorage.setItem("udx_preferred_translator", t);
    } catch {}
    if (settings) {
      const next = { ...settings, preferred_translator: t };
      setSettings(next);
      await api.updateSettings(next).catch(() => {});
    }
  };

  const handleCheckSources = async () => {
    setTesting(true);
    try {
      const results = await api.checkSources();
      const map: Record<string, SourceStatus> = {};
      results.forEach((r) => {
        map[r.url] = r;
      });
      setSourceStatus(map);
    } catch {
      // ignore — leave previous statuses
    } finally {
      setTesting(false);
    }
  };

  const handleSaveProxy = async () => {
    if (!settings) return;
    setSavingProxy(true);
    try {
      const next = { ...settings, proxy_url: proxyInput.trim() };
      await api.updateSettings(next);
      setSettings(next);
    } finally {
      setSavingProxy(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateInfo(null);
    try {
      const res = await fetch("https://api.github.com/repos/thecapibara/KFDX/releases?per_page=30", {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) {
        setUpdateInfo({ message: `Актуальна версія (v${APP_VERSION})` });
        return;
      }
      const releases = (await res.json()) as Array<{
        tag_name?: string;
        html_url?: string;
        draft?: boolean;
        prerelease?: boolean;
      }>;
      const data = Array.isArray(releases)
        ? releases.find(
            (r) => !r.draft && !r.prerelease && typeof r.tag_name === "string" && r.tag_name.startsWith("udx-tv-v")
          )
        : undefined;
      const latest = (data?.tag_name || "").replace(/^udx-tv-v/, "").replace(/^v/, "");
      if (latest && latest !== APP_VERSION) {
        setUpdateInfo({ message: `Доступна версія v${latest}`, url: data?.html_url });
      } else {
        setUpdateInfo({ message: `У вас найновіша версія (v${APP_VERSION})` });
      }
    } catch {
      setUpdateInfo({ message: "Не вдалося перевірити оновлення" });
    } finally {
      setCheckingUpdate(false);
    }
  };

  if (!isOpen) return null;

  const navItems: Array<{
    id: "appearance" | "playback" | "sources" | "sync" | "about";
    label: string;
    icon: React.ReactNode;
  }> = [
    { id: "appearance", label: "Вигляд і звук", icon: <Sparkles className="w-5 h-5" /> },
    { id: "playback", label: "Відтворення", icon: <Film className="w-5 h-5" /> },
    { id: "sources", label: "Джерела", icon: <Server className="w-5 h-5" /> },
    { id: "sync", label: "Синхронізація", icon: <Cloud className="w-5 h-5" /> },
    { id: "about", label: "Про UDX-TV", icon: <Info className="w-5 h-5" /> },
  ];

  return (
    <div
      data-modal-open="true"
      data-tv-scope="modal"
      className="fixed inset-0 z-50 bg-[var(--bg-base,#000000)]/98 flex text-white select-none"
    >
      {/* Left 10-foot Android TV Sidebar */}
      <aside className="w-72 lg:w-80 bg-[var(--bg-surface,#050507)]/95 border-r border-white/10 p-6 flex flex-col justify-between shrink-0">
        <div className="space-y-8">
          {/* Brand Header */}
          <div className="flex items-center gap-3.5 px-2">
            <img
              src="./icon-tv.png"
              alt="UDX-TV"
              className="w-11 h-11 rounded-2xl object-contain shrink-0"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xl font-black tracking-tight text-white">
                  UDX-TV<span className="text-rose-500">.</span>
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/10 text-[11px] font-mono font-semibold text-zinc-300">
                  v{APP_VERSION}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">Налаштування телевізора</p>
            </div>
          </div>

          {/* Vertical D-Pad Navigation Categories */}
          <nav className="space-y-2">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tv-focusable
                  data-tv-autofocus={active ? "true" : undefined}
                  onClick={() => {
                    playButtonClickSound();
                    setActiveTab(item.id);
                  }}
                  className={cn(
                    "w-full flex items-center gap-3.5 px-4 py-4 rounded-2xl text-left text-base font-bold transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                    active
                      ? "bg-rose-600 text-white shadow-lg shadow-rose-600/25"
                      : "bg-white/[0.03] text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                  )}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Close Action */}
        <button
          type="button"
          data-tv-focusable
          onClick={() => {
            playButtonClickSound();
            onClose();
          }}
          className="w-full flex items-center justify-center gap-2.5 px-4 py-3.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 font-bold text-sm transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
        >
          <X className="w-5 h-5" />
          <span>Закрити (Back)</span>
        </button>
      </aside>

      {/* Right Spacious TV Content Pane */}
      <main className="flex-1 overflow-y-auto p-8 lg:p-12">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* ================= TAB 1: APPEARANCE & SOUND ================= */}
          {activeTab === "appearance" && (
            <>
              <div>
                <h2 className="text-2xl font-black text-white">Вигляд і звук</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  Налаштування контрасту OLED-екрана та звукового супроводу пульта.
                </p>
              </div>

              <LayoutModeSelector />
              <UiScaleSelector />

              {/* Accent Color */}
              <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
                <div className="flex items-center gap-3">
                  <Palette className="w-5 h-5 text-rose-400" />
                  <span className="text-base font-bold text-white">Колірний акцент</span>
                </div>
                <div className="flex flex-wrap gap-3.5">
                  {ACCENT_OPTIONS.map((opt) => {
                    const isSelected = accentColor === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        data-tv-focusable
                        onClick={() => {
                          playButtonClickSound();
                          setAccentColorState(opt.id);
                          setAccentColor(opt.id);
                        }}
                        title={opt.name}
                        className={cn(
                          "w-12 h-12 rounded-full flex items-center justify-center transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                          isSelected ? "ring-2 ring-white scale-110" : "opacity-80 hover:opacity-100"
                        )}
                        style={{ backgroundColor: opt.hex }}
                      >
                        {isSelected && <Check className="w-5 h-5 text-white stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* OLED Background Depth */}
              <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
                <div className="flex items-center gap-3">
                  <Moon className="w-5 h-5 text-rose-400" />
                  <span className="text-base font-bold text-white">Глибина темної теми</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    data-tv-focusable
                    onClick={() => {
                      playButtonClickSound();
                      setBgThemeState("oled");
                      setBgTheme("oled");
                    }}
                    className={cn(
                      "flex items-center gap-3.5 p-4 rounded-2xl border text-left transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                      bgTheme === "oled"
                        ? "bg-rose-600/15 border-rose-500 text-white"
                        : "bg-black/40 border-white/10 text-zinc-300"
                    )}
                  >
                    <div className="w-9 h-9 rounded-lg bg-black border border-white/30 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">True OLED (#000000)</div>
                      <div className="text-xs text-zinc-400">Абсолютний чорний для ТВ</div>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-tv-focusable
                    onClick={() => {
                      playButtonClickSound();
                      setBgThemeState("obsidian");
                      setBgTheme("obsidian");
                    }}
                    className={cn(
                      "flex items-center gap-3.5 p-4 rounded-2xl border text-left transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                      bgTheme === "obsidian"
                        ? "bg-rose-600/15 border-rose-500 text-white"
                        : "bg-zinc-900/50 border-white/10 text-zinc-300"
                    )}
                  >
                    <div className="w-9 h-9 rounded-lg bg-[#14161f] border border-white/30 shrink-0" />
                    <div>
                      <div className="text-sm font-bold">Obsidian (#14161f)</div>
                      <div className="text-xs text-zinc-400">М'який глибокий темний фон</div>
                    </div>
                  </button>
                </div>
              </div>

              <TvSwitch
                checked={oledCare}
                onToggle={() => {
                  const next = !oledCare;
                  setOledCareState(next);
                  setOledCare(next);
                }}
                label="OLED Care (захист екрана)"
                description="М'який білий текст (82%) проти ореолу та вигоряння на OLED ТВ"
                icon={<Moon className="w-5 h-5" />}
              />

              <TvSwitch
                checked={startupSound}
                onToggle={() => {
                  const next = !startupSound;
                  setStartupSound(next);
                  try {
                    localStorage.setItem("udx_startup_sound", next ? "true" : "false");
                  } catch {}
                  if (settings) {
                    const updated = { ...settings, startup_sound: next };
                    setSettings(updated);
                    api.updateSettings(updated).catch(() => {});
                  }
                }}
                label="Звук запуску"
                description="Відтворювати фірмовий звук при старті UDX-TV"
                icon={<Volume2 className="w-5 h-5" />}
              />

              <TvSwitch
                checked={uiSounds}
                onToggle={() => {
                  const next = !uiSounds;
                  setUiSounds(next);
                  setUiSoundsEnabled(next);
                }}
                label="Звуки навігації (D-pad)"
                description="Тактильний звуковий відгук при русі пультом і відкритті карток"
                icon={<Volume2 className="w-5 h-5" />}
              />
            </>
          )}

          {/* ================= TAB 2: PLAYBACK ================= */}
          {activeTab === "playback" && (
            <>
              <div>
                <h2 className="text-2xl font-black text-white">Відтворення та якість</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  Параметри потоку за замовчуванням для телевізора.
                </p>
              </div>

              {/* Default Quality */}
              <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
                <div className="flex items-center gap-3">
                  <Sliders className="w-5 h-5 text-rose-400" />
                  <span className="text-base font-bold text-white">Якість відео за замовчуванням</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {QUALITY_OPTIONS.map((q) => {
                    const selected = preferredQuality === q;
                    return (
                      <button
                        key={q}
                        type="button"
                        data-tv-focusable
                        onClick={() => {
                          playButtonClickSound();
                          handleQualityChange(q);
                        }}
                        className={cn(
                          "py-3 rounded-xl text-sm font-bold border transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                          selected
                            ? "bg-rose-600 border-rose-500 text-white"
                            : "bg-zinc-950/70 border-white/10 text-zinc-300 hover:text-white"
                        )}
                      >
                        {q}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preferred Translator (free text + presets, like UDX) */}
              <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
                <div className="flex items-center gap-3">
                  <Film className="w-5 h-5 text-rose-400" />
                  <span className="text-base font-bold text-white">Пріоритетна озвучка</span>
                </div>
                <p className="text-sm text-zinc-400">
                  Плеєр спробує автоматично обрати цю озвучку, якщо її назва збігається.
                </p>
                <input
                  type="text"
                  value={preferredTranslator}
                  onChange={(e) => handleTranslatorChange(e.target.value)}
                  data-tv-focusable
                  placeholder="Наприклад: Український, Eneyida, UASerials"
                  className="w-full px-4 py-3 rounded-xl bg-zinc-950 border border-white/15 text-white placeholder-zinc-500 text-sm focus:outline-none focus:ring-4 focus:ring-rose-500"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-zinc-500">Швидкі пресети:</span>
                  {TRANSLATOR_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      data-tv-focusable
                      onClick={() => {
                        playButtonClickSound();
                        handleTranslatorChange(preset);
                      }}
                      className={cn(
                        "px-3 py-1.5 rounded-lg text-xs font-bold border transition-[transform,opacity,background-color,border-color] cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500",
                        preferredTranslator === preset
                          ? "bg-rose-600 border-rose-500 text-white"
                          : "bg-zinc-950/70 border-white/10 text-zinc-300 hover:text-white"
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <TvSwitch
                checked={autoplayNext}
                onToggle={() => {
                  const next = !autoplayNext;
                  setAutoplayNext(next);
                  try {
                    localStorage.setItem("udx_autoplay_next", next ? "true" : "false");
                  } catch {}
                  if (settings) {
                    const updated = { ...settings, autoplay_next: next };
                    setSettings(updated);
                    api.updateSettings(updated).catch(() => {});
                  }
                }}
                label="Автоперехід до наступної серії"
                description="Автоматично запускати наступний епізод серіалу після завершення поточного"
                icon={<Play className="w-5 h-5" />}
              />
            </>
          )}

          {/* ================= TAB 3: SOURCES ================= */}
          {activeTab === "sources" && (
            <>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-2xl font-black text-white">Джерела</h2>
                  <p className="text-sm text-zinc-400 mt-1">
                    Усі чотири джерела працюють у тандемі — каталоги, пошук і озвучки
                    об'єднуються автоматично без дублів.
                  </p>
                </div>
                <button
                  type="button"
                  data-tv-focusable
                  disabled={testing}
                  onClick={() => {
                    playButtonClickSound();
                    handleCheckSources();
                  }}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-white font-bold text-sm transition-[transform,opacity,background-color,border-color] cursor-pointer disabled:opacity-50 shrink-0 focus:outline-none focus:ring-4 focus:ring-rose-500"
                >
                  <RefreshCw className={cn("w-4 h-4", testing && "animate-spin")} />
                  <span>{testing ? "Перевірка..." : "Перевірити"}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {SOURCES.map((source) => {
                  let host = source.url;
                  try {
                    host = new URL(source.url).hostname;
                  } catch {}
                  const status = sourceStatus[source.url];
                  return (
                    <div
                      key={source.url}
                      className="p-4 rounded-2xl border border-white/10 bg-white/[0.03] flex flex-col justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "w-2.5 h-2.5 rounded-full shrink-0",
                              status?.online
                                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]"
                                : status
                                  ? "bg-rose-500"
                                  : "bg-zinc-600"
                            )}
                          />
                          <span className="text-base font-black text-white tracking-tight">
                            {source.name}
                          </span>
                        </div>
                        <div className="text-xs font-mono text-zinc-400 mt-1 truncate">{host}</div>
                        <p className="text-sm text-zinc-500 mt-1.5 leading-snug">{source.desc}</p>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/5 text-xs">
                        {status ? (
                          status.online ? (
                            <span className="text-emerald-400 font-semibold">
                              Онлайн • {status.latency_ms} мс
                            </span>
                          ) : (
                            <span className="text-rose-400 font-semibold">
                              {status.message || "Офлайн"}
                            </span>
                          )
                        ) : (
                          <span className="text-zinc-500 font-mono">—</span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-white/5 text-zinc-400 border border-white/10 text-[10px] font-bold">
                          У тандемі
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Proxy Settings (matches UDX) */}
              <div className="p-5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-zinc-400" />
                  <span className="text-sm font-bold text-white">
                    HTTP / SOCKS5 проксі (опціонально)
                  </span>
                </div>
                <p className="text-xs text-zinc-500">
                  Використовуйте лише якщо провайдер обмежує доступ до сайтів.
                </p>
                <div className="flex gap-2.5">
                  <input
                    type="text"
                    value={proxyInput}
                    onChange={(e) => setProxyInput(e.target.value)}
                    data-tv-focusable
                    placeholder="socks5://127.0.0.1:9050 або http://user:pass@host:port"
                    className="flex-1 px-4 py-3 rounded-xl bg-zinc-950 border border-white/15 text-white placeholder-zinc-500 text-sm focus:outline-none focus:ring-4 focus:ring-rose-500"
                  />
                  <button
                    type="button"
                    data-tv-focusable
                    disabled={savingProxy}
                    onClick={() => {
                      playButtonClickSound();
                      handleSaveProxy();
                    }}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm cursor-pointer disabled:opacity-50 focus:outline-none focus:ring-4 focus:ring-rose-400"
                  >
                    {savingProxy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4" />
                    )}
                    <span>Зберегти</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* ================= TAB 4: ABOUT ================= */}
          {activeTab === "sync" && <TvSyncSection />}

          {activeTab === "about" && (
            <>
              <div>
                <h2 className="text-2xl font-black text-white">Про UDX-TV</h2>
                <p className="text-sm text-zinc-400 mt-1">
                  Клієнт для Android TV, Samsung Tizen та LG webOS.
                </p>
              </div>

              <div className="p-6 rounded-2xl bg-white/[0.04] border border-white/10 space-y-5">
                <div className="flex items-center gap-4">
                  <img
                    src="./icon-tv.png"
                    alt="UDX-TV"
                    className="w-16 h-16 rounded-2xl object-contain shrink-0"
                  />
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="text-2xl font-black text-white">
                        UDX-TV<span className="text-rose-500">.</span>
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-rose-600/20 border border-rose-500/35 text-xs font-mono font-bold text-rose-300">
                        v{APP_VERSION}
                      </span>
                    </div>
                    <p className="text-sm text-zinc-400 mt-1">
                      10-foot Smart TV інтерфейс • Розробник: <span className="text-white font-semibold">justgl</span>
                    </p>
                  </div>
                </div>

                <p className="text-sm text-zinc-400 leading-relaxed">
                  UDX-TV агрегує Eneyida, UASerials, UAFLIX та AniTube. Метадані й відеопотоки
                  завантажуються напряму з джерел; застосунок не зберігає та не розповсюджує
                  медіафайли.
                </p>
              </div>

              {/* OTA update check (GitHub Releases) */}
              <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <RefreshCw className="w-5 h-5 text-rose-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-base font-bold text-white">Оновлення</div>
                      <div className="text-sm text-zinc-400">
                        Перевірити останній реліз UDX-TV на GitHub
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-tv-focusable
                    disabled={checkingUpdate}
                    onClick={() => {
                      playButtonClickSound();
                      handleCheckUpdate();
                    }}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-sm transition-[transform,opacity,background-color,border-color] cursor-pointer disabled:opacity-50 shrink-0 focus:outline-none focus:ring-4 focus:ring-rose-400"
                  >
                    {checkingUpdate ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RefreshCw className="w-4 h-4" />
                    )}
                    <span>{checkingUpdate ? "Перевірка..." : "Перевірити"}</span>
                  </button>
                </div>

                {updateInfo && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <span className="text-sm text-zinc-300">{updateInfo.message}</span>
                    {updateInfo.url && (
                      <button
                        type="button"
                        data-tv-focusable
                        onClick={() => {
                          playButtonClickSound();
                          window.open(updateInfo.url, "_blank");
                        }}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/10 text-sm font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>Відкрити реліз</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* TV Remote Guide */}
              <div className="p-6 rounded-2xl bg-white/[0.04] border border-white/10 space-y-4">
                <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-300">
                  Керування з пульта ДК (TV Remote)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                  <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-950/80 border border-white/10">
                    <span className="text-zinc-300">Навігація</span>
                    <kbd className="px-2.5 py-1 rounded-lg bg-white/10 font-mono text-xs text-white">
                      D-Pad (↑ ↓ ← →)
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-950/80 border border-white/10">
                    <span className="text-zinc-300">Вибір / Пауза</span>
                    <kbd className="px-2.5 py-1 rounded-lg bg-white/10 font-mono text-xs text-white">
                      OK / Enter
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-950/80 border border-white/10">
                    <span className="text-zinc-300">Назад / Закрити</span>
                    <kbd className="px-2.5 py-1 rounded-lg bg-white/10 font-mono text-xs text-white">
                      Return / Back
                    </kbd>
                  </div>
                  <div className="flex items-center justify-between p-3.5 rounded-xl bg-zinc-950/80 border border-white/10">
                    <span className="text-zinc-300">Перемотка у плеєрі</span>
                    <kbd className="px-2.5 py-1 rounded-lg bg-white/10 font-mono text-xs text-white">
                      ← / → (±10с)
                    </kbd>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
