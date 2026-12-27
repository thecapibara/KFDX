import React, { useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gauge,
  List,
  Loader2,
  Lock,
  Maximize2,
  Mic,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Settings,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Subtitles,
  Sun,
  Unlock,
  Volume2,
  X,
} from "lucide-react";
import type {
  EpisodeProgress,
  EpisodeTab,
  SeasonTab,
  StreamQuality,
  SubtitleTrack,
  Translator,
} from "@kfdx/tv-core";
import { isNativeAndroidMobile, mobilePlatform } from "../platform/bridge";
import { getMobileShellConfig } from "../config";
import {
  DEFAULT_LABS_CONFIG,
  MOBILE_LUT_PRESETS,
  getAudioBoost,
  getAutoplayNext,
  getGesturesEnabled,
  getLabsConfig,
  getPreferredQuality,
  getSeekStepSec,
  setAudioBoost,
  setLabsConfig,
  type MobileAudioBoost,
  type MobileLabsConfig,
} from "../services/theme";

interface MobilePlayerProps {
  title: string;
  subtitle?: string;
  qualities: StreamQuality[];
  subtitles?: SubtitleTrack[];
  translators?: Translator[];
  activeTranslatorId?: string;
  onTranslatorChange?: (tr: Translator, currentPosSec: number) => Promise<void>;
  seasons?: SeasonTab[];
  episodes?: EpisodeTab[];
  activeSeason?: number | null;
  activeEpisode?: number | null;
  episodeProgress?: EpisodeProgress[];
  onEpisodeChange?: (season: number, episode: number) => Promise<void>;
  referer?: string;
  initialPositionSec?: number;
  onSaveProgress?: (posSec: number, durSec: number) => void;
  onClose: () => void;
}

type SheetView =
  | "main"
  | "quality"
  | "translator"
  | "subtitles"
  | "speed"
  | "boost"
  | "aspect"
  | "sleep"
  | "labs";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const BOOSTS: MobileAudioBoost[] = [100, 150, 200];
const SLEEP_OPTIONS = [0, 15, 30, 60, 90];
const ASPECT_LABELS: Record<"fit" | "zoom" | "fill", string> = {
  fit: "Вписати",
  zoom: "Зум",
  fill: "Розтягти",
};

function fmt(sec: number): string {
  if (!sec || Number.isNaN(sec) || sec <= 0) return "0:00";
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`
    : `${m}:${String(r).padStart(2, "0")}`;
}

function parseQualityHeight(label: string): number {
  const m = label.match(/(\d{3,4})p/i);
  return m ? parseInt(m[1], 10) : 0;
}

export const MobilePlayer: React.FC<MobilePlayerProps> = ({
  title,
  subtitle,
  qualities,
  subtitles = [],
  translators = [],
  activeTranslatorId,
  onTranslatorChange,
  seasons = [],
  episodes = [],
  activeSeason,
  activeEpisode,
  episodeProgress = [],
  onEpisodeChange,
  referer = "",
  initialPositionSec = 0,
  onSaveProgress,
  onClose,
}) => {
  const native = isNativeAndroidMobile();
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const seekStep = useMemo(() => getSeekStepSec(), []);
  const gesturesEnabled = useMemo(() => getGesturesEnabled(), []);
  const autoplayNext = useMemo(() => getAutoplayNext(), []);

  const pickInitialQuality = (): StreamQuality => {
    const pref = getPreferredQuality();
    if (pref !== "auto" && qualities.length > 1) {
      const target = parseInt(pref, 10);
      const exact = qualities.find((q) => parseQualityHeight(q.label) === target);
      if (exact) return exact;
    }
    return qualities[0];
  };

  const [selectedQ, setSelectedQ] = useState<StreamQuality>(pickInitialQuality);
  const [hlsHeights, setHlsHeights] = useState<number[]>([]);
  const [selectedMaxHeight, setSelectedMaxHeight] = useState<number>(() => {
    const pref = getPreferredQuality();
    return pref === "auto" ? 0 : parseInt(pref, 10) || 0;
  });
  const [activeSubUrl, setActiveSubUrl] = useState<string>("");
  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [pos, setPos] = useState(initialPositionSec);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [showRemaining, setShowRemaining] = useState(false);
  const [osd, setOsd] = useState(true);
  const [osdTick, setOsdTick] = useState(0);
  const [locked, setLocked] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [aspect, setAspect] = useState<"fit" | "fill" | "zoom">("fit");
  const [boost, setBoost] = useState<MobileAudioBoost>(getAudioBoost);
  const [labs, setLabs] = useState<MobileLabsConfig>(getLabsConfig);
  const [sleepMin, setSleepMin] = useState(0);
  const [sleepLeftSec, setSleepLeftSec] = useState(0);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetView, setSheetView] = useState<SheetView>("main");
  const [epDrawerOpen, setEpDrawerOpen] = useState(false);
  const [drawerSeason, setDrawerSeason] = useState<number>(activeSeason || 1);
  const [autoNextCountdown, setAutoNextCountdown] = useState<number | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [switchingStream, setSwitchingStream] = useState(false);

  const [gestureLabel, setGestureLabel] = useState<string | null>(null);
  const [labsToast, setLabsToast] = useState<string | null>(null);
  const [labsFallbackActive, setLabsFallbackActive] = useState(false);
  const [playerError, setPlayerError] = useState<string | null>(null);

  const onSaveProgressRef = useRef(onSaveProgress);
  onSaveProgressRef.current = onSaveProgress;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onEpisodeChangeRef = useRef(onEpisodeChange);
  onEpisodeChangeRef.current = onEpisodeChange;
  const endedHandledRef = useRef(false);
  const posRef = useRef(initialPositionSec);
  const durRef = useRef(0);
  const lastSaveAtRef = useRef(0);
  const seekingRef = useRef(false);
  const brightnessRef = useRef(0.75);
  const volumeRef = useRef(0.75);
  const touchStartRef = useRef<{
    x: number;
    y: number;
    lastY: number;
    side: "left" | "right";
    mode: "seek" | "brightness" | "volume" | null;
    startPos: number;
    targetPos: number;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; side: "left" | "right" } | null>(null);
  const gestureSwipedRef = useRef(false);

  const streamUrl = selectedQ?.hls_url || selectedQ?.mp4_url || "";

  // Sync selected quality when switching episodes/translators
  useEffect(() => {
    if (qualities.length > 0) {
      setSelectedQ(pickInitialQuality());
    }
    posRef.current = initialPositionSec;
    setPos(initialPositionSec);
    setAutoNextCountdown(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qualities, initialPositionSec]);

  useEffect(() => {
    if (activeSeason) setDrawerSeason(activeSeason);
  }, [activeSeason]);

  const bumpOsd = () => {
    setOsd(true);
    setOsdTick((t) => t + 1);
  };

  // Compute prev/next episode
  const { prevEp, nextEp } = useMemo(() => {
    if (!episodes.length || !activeSeason || !activeEpisode) {
      return { prevEp: null, nextEp: null };
    }
    const sorted = [...episodes].sort((a, b) => {
      const sa = parseInt(a.season_id, 10) || 1;
      const sb = parseInt(b.season_id, 10) || 1;
      if (sa !== sb) return sa - sb;
      return (parseInt(a.episode_id, 10) || 1) - (parseInt(b.episode_id, 10) || 1);
    });
    const idx = sorted.findIndex(
      (e) =>
        (parseInt(e.season_id, 10) || 1) === activeSeason &&
        (parseInt(e.episode_id, 10) || 1) === activeEpisode
    );
    if (idx < 0) return { prevEp: null, nextEp: null };
    const prev = idx > 0 ? sorted[idx - 1] : null;
    const next = idx < sorted.length - 1 ? sorted[idx + 1] : null;
    return {
      prevEp: prev
        ? { season: parseInt(prev.season_id, 10) || 1, episode: parseInt(prev.episode_id, 10) || 1 }
        : null,
      nextEp: next
        ? { season: parseInt(next.season_id, 10) || 1, episode: parseInt(next.episode_id, 10) || 1 }
        : null,
    };
  }, [episodes, activeSeason, activeEpisode]);

  useEffect(() => {
    if (native) {
      document.documentElement.classList.add("kfdx-external-video");
      mobilePlatform.player.setAudioBoost(boost);
    }
    mobilePlatform.player.setOrientation("landscape");
    return () => {
      if (native) {
        document.documentElement.classList.remove("kfdx-external-video");
      }
      if (durRef.current > 0 && onSaveProgressRef.current) {
        onSaveProgressRef.current(posRef.current, durRef.current);
      }
      mobilePlatform.player.stop();
      mobilePlatform.player.setOrientation("sensor");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native]);

  useEffect(() => {
    if (!osd || !playing || locked || sheetOpen || epDrawerOpen) return;
    const timer = window.setTimeout(() => setOsd(false), 3500);
    return () => window.clearTimeout(timer);
  }, [osd, playing, locked, sheetOpen, epDrawerOpen, osdTick]);

  const nextEpRef = useRef(nextEp);
  nextEpRef.current = nextEp;

  // Reset endedHandledRef & flush progress when switching episodes/stream
  useEffect(() => {
    endedHandledRef.current = false;
    setLabsFallbackActive(false);
    setActiveSubUrl("");
    setAutoNextCountdown(null);
  }, [streamUrl, activeSeason, activeEpisode]);

  // Sleep timer
  useEffect(() => {
    if (sleepMin <= 0) {
      setSleepLeftSec(0);
      return;
    }
    setSleepLeftSec(sleepMin * 60);
    const id = window.setInterval(() => {
      setSleepLeftSec((s) => {
        if (s <= 1) {
          window.clearInterval(id);
          if (durRef.current > 0 && onSaveProgressRef.current) {
            onSaveProgressRef.current(posRef.current, durRef.current);
          }
          window.setTimeout(() => onCloseRef.current(), 0);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepMin]);

  // Auto-next countdown
  useEffect(() => {
    if (autoNextCountdown === null) return;
    if (autoNextCountdown <= 0) {
      setAutoNextCountdown(null);
      const ne = nextEpRef.current;
      if (ne && onEpisodeChangeRef.current) {
        onEpisodeChangeRef.current(ne.season, ne.episode);
      }
      return;
    }
    const t = window.setTimeout(() => setAutoNextCountdown((c) => (c !== null ? c - 1 : null)), 1000);
    return () => window.clearTimeout(t);
  }, [autoNextCountdown]);

  // Native ExoPlayer playback
  useEffect(() => {
    if (!native || !streamUrl) return;
    setPlayerError(null);
    setBuffering(true);
    mobilePlatform.player.play(streamUrl, referer, posRef.current, activeSubUrl);
    if (selectedMaxHeight > 0) {
      mobilePlatform.player.setVideoQuality(selectedMaxHeight);
    }

    const offState = mobilePlatform.player.onState((st) => {
      setPlaying(st.playing);
      setBuffering(st.buffering);
      if (!seekingRef.current) setPos(st.positionSec);
      setDur(st.durationSec);
      setBuffered(st.bufferedSec || 0);
      posRef.current = st.positionSec;
      durRef.current = st.durationSec;
      if (st.error) {
        setPlayerError(st.error);
        setBuffering(false);
      }
      if (st.ended && !endedHandledRef.current && nextEpRef.current && autoplayNext && onEpisodeChangeRef.current) {
        endedHandledRef.current = true;
        setAutoNextCountdown(5);
      }
      if (st.durationSec > 0 && onSaveProgressRef.current) {
        const now = Date.now();
        if (now - lastSaveAtRef.current >= 5000) {
          lastSaveAtRef.current = now;
          onSaveProgressRef.current(st.positionSec, st.durationSec);
        }
      }
    });

    const offTracks = mobilePlatform.player.onTracks((tr) => {
      if (Array.isArray(tr.heights) && tr.heights.length > 0) {
        setHlsHeights(tr.heights);
      }
    });

    const onLabsFallback = () => {
      setLabsFallbackActive(true);
      setLabsToast("Labs Lite вимкнено для цього потоку (GPU)");
      window.setTimeout(() => setLabsToast(null), 4000);
    };
    window.addEventListener("kfdx-mobile-labs-fallback", onLabsFallback);

    return () => {
      offState();
      offTracks();
      window.removeEventListener("kfdx-mobile-labs-fallback", onLabsFallback);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, streamUrl, referer, retryToken]);

  // Browser fallback via hls.js (with automatic local dev-proxy fallback for Origin-gated CDNs like tortuga.tw)
  useEffect(() => {
    if (native || !videoRef.current || !streamUrl) return;
    const video = videoRef.current;
    let hls: Hls | null = null;
    let disposed = false;
    let triedProxy = false;
    setPlayerError(null);
    setBuffering(true);

    const isLocalHost =
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
    const devProxy = isLocalHost ? getMobileShellConfig().devProxyPath : "";

    const createDevProxyHlsLoader = (proxyPath: string) => {
      const BaseLoader = Hls.DefaultConfig.loader;
      return class DevProxyHlsLoader extends BaseLoader {
        load(context: any, config: any, callbacks: any) {
          const origUrl: string = context.url;
          const shouldProxy = /^https?:\/\//i.test(origUrl) && !origUrl.includes(proxyPath);
          const proxiedContext = shouldProxy
            ? { ...context, url: `${proxyPath}?url=${encodeURIComponent(origUrl)}` }
            : context;
          const wrappedCallbacks = shouldProxy
            ? {
                ...callbacks,
                onSuccess: (response: any, stats: any, ctx: any, networkDetails: any) => {
                  callbacks.onSuccess(
                    { ...response, url: origUrl },
                    stats,
                    { ...ctx, url: origUrl },
                    networkDetails
                  );
                },
                onError: (response: any, ctx: any, networkDetails: any, stats: any) => {
                  callbacks.onError(response, { ...ctx, url: origUrl }, networkDetails, stats);
                },
                onTimeout: (stats: any, ctx: any, networkDetails: any) => {
                  callbacks.onTimeout(stats, { ...ctx, url: origUrl }, networkDetails);
                },
              }
            : callbacks;
          super.load(proxiedContext, config, wrappedCallbacks);
        }
      };
    };

    const startHls = (useProxy: boolean) => {
      if (disposed) return;
      hls?.destroy();
      hls = new Hls(
        useProxy && devProxy
          ? {
              loader: createDevProxyHlsLoader(devProxy) as any,
              xhrSetup: (xhr) => {
                if (referer) xhr.setRequestHeader("X-RDX-Referer", referer);
              },
            }
          : {}
      );
      hlsRef.current = hls;
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        const heights = Array.from(
          new Set(data.levels.map((l) => l.height).filter((h) => h > 0))
        ).sort((a, b) => b - a);
        setHlsHeights(heights);
        video.playbackRate = speed;
        if (posRef.current > 0) video.currentTime = posRef.current;
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          if (
            data.type === Hls.ErrorTypes.NETWORK_ERROR &&
            !useProxy &&
            devProxy &&
            !triedProxy
          ) {
            triedProxy = true;
            startHls(true);
            return;
          }
          setPlayerError("Не вдалося завантажити HLS-потік");
          setBuffering(false);
        }
      });
    };

    if (streamUrl.includes(".m3u8") && Hls.isSupported()) {
      startHls(Boolean(devProxy && /tortuga\./i.test(streamUrl)));
    } else {
      hlsRef.current = null;
      setHlsHeights([]);
      video.src = streamUrl;
      const onLoaded = () => {
        video.playbackRate = speed;
        if (posRef.current > 0) video.currentTime = posRef.current;
        video.play().catch(() => {});
      };
      video.addEventListener("loadedmetadata", onLoaded, { once: true });
      video.play().catch(() => {});
      return () => {
        video.removeEventListener("loadedmetadata", onLoaded);
        disposed = true;
        hls?.destroy();
        hlsRef.current = null;
      };
    }

    return () => {
      disposed = true;
      hls?.destroy();
      hlsRef.current = null;
    };
  }, [native, streamUrl, referer, retryToken]);

  // Back button closes sheets/drawers first, otherwise exits player immediately
  useEffect(() => {
    return mobilePlatform.onBack(() => {
      if (sheetOpen) {
        setSheetOpen(false);
        setSheetView("main");
        return;
      }
      if (epDrawerOpen) {
        setEpDrawerOpen(false);
        return;
      }
      if (locked) {
        setOsd(true);
        return;
      }
      onClose();
    });
  }, [sheetOpen, epDrawerOpen, locked, onClose]);

  const seekTo = (sec: number) => {
    const maxPos = durRef.current > 0 ? durRef.current : sec;
    const target = Math.max(0, Math.min(maxPos, sec));
    setPos(target);
    posRef.current = target;
    if (native) mobilePlatform.player.seek(target);
    else if (videoRef.current) videoRef.current.currentTime = target;
  };

  const togglePlay = () => {
    if (playing) {
      if (native) mobilePlatform.player.pause();
      else videoRef.current?.pause();
      setPlaying(false);
    } else {
      if (native) mobilePlatform.player.resume();
      else videoRef.current?.play().catch(() => {});
      setPlaying(true);
    }
    bumpOsd();
  };

  const selectSpeed = (next: number) => {
    setSpeed(next);
    if (native) mobilePlatform.player.setSpeed(next);
    else if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const selectAspect = (next: "fit" | "fill" | "zoom") => {
    setAspect(next);
    if (native) mobilePlatform.player.setAspect(next);
  };

  const selectBoost = (next: MobileAudioBoost) => {
    setBoost(next);
    setAudioBoost(next);
  };

  const selectSubtitle = (url: string) => {
    setActiveSubUrl(url);
    if (native) mobilePlatform.player.setSubtitle(url);
  };

  const selectHlsHeight = (height: number) => {
    setSelectedMaxHeight(height);
    if (native) {
      mobilePlatform.player.setVideoQuality(height);
    } else if (hlsRef.current) {
      if (height <= 0) {
        hlsRef.current.currentLevel = -1;
      } else {
        const idx = hlsRef.current.levels.findIndex((l) => l.height === height);
        if (idx >= 0) hlsRef.current.currentLevel = idx;
      }
    }
  };

  const updateLabs = (patch: Partial<MobileLabsConfig>) => {
    setLabsFallbackActive(false);
    const next = { ...labs, ...patch };
    setLabs(next);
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

  const webLabsFilter = useMemo(() => {
    if (native || !labs.enabled) return undefined;
    const parts: string[] = [];
    const t = Math.max(0, Math.min(1, labs.lutIntensity / 100));
    let contrast = 1 + labs.contrast / 100;
    let saturate = 1 + labs.saturation / 100;
    let sepia = 0;
    let grayscale = 0;
    let hue = 0;
    switch (labs.lutPreset) {
      case "kodak_2383":
        contrast *= 1 + 0.14 * t;
        saturate *= 1 + 0.12 * t;
        sepia += 0.14 * t;
        break;
      case "teal_orange":
        contrast *= 1 + 0.12 * t;
        saturate *= 1 + 0.2 * t;
        hue -= 8 * t;
        break;
      case "fuji_eterna":
        contrast *= 1 - 0.1 * t;
        saturate *= 1 - 0.18 * t;
        hue += 5 * t;
        break;
      case "warm_vintage":
        sepia += 0.42 * t;
        saturate *= 1 - 0.12 * t;
        break;
      case "anime_vivid":
        contrast *= 1 + 0.1 * t;
        saturate *= 1 + 0.42 * t;
        break;
      case "neo_noir":
        grayscale = t;
        contrast *= 1 + 0.28 * t;
        break;
      case "oled_cinema":
        contrast *= 1 + 0.24 * t;
        saturate *= 1 + 0.14 * t;
        break;
    }
    if (labs.warmth > 0) sepia += (labs.warmth / 100) * 0.6;
    if (labs.warmth < 0) contrast *= 1 + (Math.abs(labs.warmth) / 30) * 0.08;
    if (Math.abs(contrast - 1) > 0.005) parts.push(`contrast(${contrast.toFixed(2)})`);
    if (Math.abs(saturate - 1) > 0.005) parts.push(`saturate(${saturate.toFixed(2)})`);
    if (grayscale > 0.005) parts.push(`grayscale(${grayscale.toFixed(2)})`);
    if (sepia > 0.005) parts.push(`sepia(${sepia.toFixed(2)})`);
    if (Math.abs(hue) > 0.5) parts.push(`hue-rotate(${hue.toFixed(1)}deg)`);
    return parts.length > 0 ? parts.join(" ") : undefined;
  }, [native, labs]);

  const currentQualityLabel = useMemo(() => {
    if (hlsHeights.length > 0) {
      return selectedMaxHeight > 0 ? `${selectedMaxHeight}p` : "Авто";
    }
    return selectedQ?.label || "Авто";
  }, [hlsHeights.length, selectedMaxHeight, selectedQ]);

  const activeTranslatorName = useMemo(() => {
    const found = translators.find((t) => t.id === activeTranslatorId);
    return found?.name || "";
  }, [translators, activeTranslatorId]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (locked || sheetOpen || epDrawerOpen || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input")) return;
    const t = e.touches[0];
    // Exclude system gesture edges (bottom pill/nav, top notification shade, side Back)
    const edgeTop = 48;
    const edgeBottom = 56;
    const edgeSide = 36;
    if (
      t.clientY < edgeTop ||
      t.clientY > window.innerHeight - edgeBottom ||
      t.clientX < edgeSide ||
      t.clientX > window.innerWidth - edgeSide
    ) {
      touchStartRef.current = null;
      return;
    }
    const side = t.clientX < window.innerWidth / 2 ? "left" : "right";
    touchStartRef.current = {
      x: t.clientX,
      y: t.clientY,
      lastY: t.clientY,
      side,
      mode: null,
      startPos: posRef.current,
      targetPos: posRef.current,
    };
    gestureSwipedRef.current = false;

    const now = Date.now();
    if (lastTapRef.current && now - lastTapRef.current.time < 280 && lastTapRef.current.side === side) {
      gestureSwipedRef.current = true;
      const delta = side === "left" ? -seekStep : seekStep;
      seekTo(posRef.current + delta);
      setGestureLabel(delta < 0 ? `↺ -${seekStep} с` : `↻ +${seekStep} с`);
      window.setTimeout(() => setGestureLabel(null), 650);
      lastTapRef.current = null;
    } else {
      lastTapRef.current = { time: now, side };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (locked || !gesturesEnabled || !start || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x;
    const dyTotal = start.y - t.clientY;

    if (start.mode === null) {
      if (Math.abs(dx) < 16 && Math.abs(dyTotal) < 16) return;
      start.mode =
        Math.abs(dx) > Math.abs(dyTotal)
          ? "seek"
          : start.side === "left"
            ? "brightness"
            : "volume";
    }

    if (start.mode === "seek") {
      gestureSwipedRef.current = true;
      seekingRef.current = true;
      const deltaSec = Math.round((dx / Math.max(window.innerWidth, 320)) * 180);
      const maxPos = durRef.current > 0 ? durRef.current : posRef.current + 600;
      const target = Math.max(0, Math.min(maxPos, start.startPos + deltaSec));
      start.targetPos = target;
      setPos(target);
      setGestureLabel(`${deltaSec >= 0 ? "+" : "-"}${fmt(Math.abs(deltaSec))} · ${fmt(target)}`);
      return;
    }

    const dy = start.lastY - t.clientY;
    if (Math.abs(dy) < 4) return;
    gestureSwipedRef.current = true;
    start.lastY = t.clientY;
    const step = dy / 220;
    if (start.mode === "brightness") {
      brightnessRef.current = Math.max(0.05, Math.min(1, brightnessRef.current + step));
      mobilePlatform.player.setBrightness(brightnessRef.current);
      setGestureLabel(`Яскравість ${Math.round(brightnessRef.current * 100)}%`);
    } else {
      volumeRef.current = Math.max(0, Math.min(1, volumeRef.current + step));
      mobilePlatform.player.setVolume(volumeRef.current);
      if (videoRef.current) videoRef.current.volume = volumeRef.current;
      setGestureLabel(`Гучність ${Math.round(volumeRef.current * 100)}%`);
    }
  };

  const handleTouchEnd = () => {
    const start = touchStartRef.current;
    if (start?.mode === "seek") {
      seekTo(start.targetPos);
      seekingRef.current = false;
    }
    touchStartRef.current = null;
    window.setTimeout(() => setGestureLabel(null), 400);
  };

  const openSettings = () => {
    setSheetView("main");
    setSheetOpen(true);
    setOsd(true);
  };

  const progressPct = dur > 0 ? Math.min(100, (pos / dur) * 100) : 0;
  const bufferedPct = dur > 0 ? Math.min(100, (buffered / dur) * 100) : 0;
  const drawerEpisodes = episodes.filter((e) => String(e.season_id) === String(drawerSeason));

  return (
    <div
      className={`fixed inset-0 z-[70] select-none overflow-hidden ${native ? "bg-transparent" : "bg-black"}`}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      onClick={() => {
        if (gestureSwipedRef.current) {
          gestureSwipedRef.current = false;
          return;
        }
        setOsd((v) => !v);
      }}
    >
      {!native && (
        <video
          ref={videoRef}
          playsInline
          onWaiting={() => setBuffering(true)}
          onPlaying={() => {
            setBuffering(false);
            setPlaying(true);
          }}
          onCanPlay={() => setBuffering(false)}
          onError={() => {
            setBuffering(false);
            setPlayerError("Не вдалося відтворити відеопотік");
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            if (!seekingRef.current) setPos(v.currentTime);
            setDur(v.duration || 0);
            if (v.buffered.length > 0) {
              setBuffered(v.buffered.end(v.buffered.length - 1));
            }
            posRef.current = v.currentTime;
            durRef.current = v.duration || 0;
            if (v.duration > 0 && onSaveProgressRef.current) {
              const now = Date.now();
              if (now - lastSaveAtRef.current >= 5000) {
                lastSaveAtRef.current = now;
                onSaveProgressRef.current(v.currentTime, v.duration);
              }
            }
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            if (nextEp && autoplayNext && onEpisodeChange) {
              setAutoNextCountdown(5);
            }
          }}
          style={webLabsFilter ? { filter: webLabsFilter } : undefined}
          className={`w-full h-full ${
            aspect === "zoom" ? "object-cover" : aspect === "fill" ? "object-fill" : "object-contain"
          }`}
        >
          {activeSubUrl && (
            <track
              key={activeSubUrl}
              kind="subtitles"
              src={activeSubUrl}
              srcLang="uk"
              label="Субтитри"
              default
            />
          )}
        </video>
      )}

      {/* Interactive Error Overlay */}
      {playerError && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 p-6"
        >
          <div className="max-w-sm w-full rounded-3xl bg-zinc-950 border border-rose-500/40 p-5 text-center space-y-4">
            <div className="text-sm font-bold text-rose-200">{playerError}</div>
            <div className="flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setPlayerError(null);
                  setRetryToken((n) => n + 1);
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 text-xs font-bold text-white cursor-pointer"
              >
                Повторити
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold text-white cursor-pointer"
              >
                Закрити
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auto-next Episode Countdown */}
      {autoNextCountdown !== null && nextEp && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute right-6 bottom-24 z-30 rounded-2xl bg-zinc-950/95 border border-white/15 p-3.5 space-y-2.5 shadow-2xl max-w-[230px]"
        >
          <div className="text-xs font-bold text-white">
            Наступна серія S{nextEp.season}E{nextEp.episode} через {autoNextCountdown}с
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setAutoNextCountdown(null);
                onEpisodeChange?.(nextEp.season, nextEp.episode);
              }}
              className="flex-1 py-1.5 rounded-xl bg-rose-600 text-[11px] font-bold text-white cursor-pointer"
            >
              Дивитись
            </button>
            <button
              type="button"
              onClick={() => setAutoNextCountdown(null)}
              className="px-3 py-1.5 rounded-xl bg-white/10 text-[11px] font-semibold text-zinc-200 cursor-pointer"
            >
              Скасувати
            </button>
          </div>
        </div>
      )}

      {/* Gesture HUD */}
      {gestureLabel && (
        <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/80 border border-white/15 text-sm font-bold text-white flex items-center gap-2 z-20">
          {gestureLabel.startsWith("Яскр") && <Sun className="w-4 h-4 text-amber-300" />}
          {gestureLabel.startsWith("Гучн") && <Volume2 className="w-4 h-4 text-rose-400" />}
          <span>{gestureLabel}</span>
        </div>
      )}

      {/* Labs fallback toast */}
      {labsToast && (
        <div className="pointer-events-none absolute top-24 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-zinc-950/90 border border-amber-500/40 text-xs font-semibold text-amber-200 shadow-xl z-30">
          {labsToast}
        </div>
      )}

      {/* Subtle buffering spinner when OSD hidden */}
      {!osd && (buffering || switchingStream) && !playerError && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10">
          <Loader2 className="w-12 h-12 text-rose-500 animate-spin" />
        </div>
      )}

      {/* OSD */}
      <div
        className={`absolute inset-0 flex flex-col justify-between py-4 bg-gradient-to-b from-black/75 via-transparent to-black/85 transition-opacity duration-200 ${
          osd ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
        style={{
          paddingLeft: "calc(var(--safe-left, 0px) + 1.5rem)",
          paddingRight: "calc(var(--safe-right, 0px) + 1.5rem)",
        }}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3">
          {!locked ? (
            <div
              onClick={(e) => {
                e.stopPropagation();
                bumpOsd();
              }}
              className="flex items-center gap-3 min-w-0"
            >
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">{title}</div>
                {subtitle && <div className="text-xs text-zinc-300 truncate">{subtitle}</div>}
              </div>
            </div>
          ) : (
            <div />
          )}

          <div
            onClick={(e) => {
              e.stopPropagation();
              bumpOsd();
            }}
            className="flex items-center gap-2 shrink-0"
          >
            {!locked && episodes.length > 0 && onEpisodeChange && (
              <button
                type="button"
                onClick={() => setEpDrawerOpen(true)}
                className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                aria-label="Серії"
              >
                <List className="w-4 h-4" />
              </button>
            )}
            {!locked && native && (
              <button
                type="button"
                onClick={() => mobilePlatform.player.enterPip()}
                className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                aria-label="PiP"
              >
                <PictureInPicture2 className="w-4 h-4" />
              </button>
            )}
            {!locked && (
              <button
                type="button"
                onClick={openSettings}
                className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
                aria-label="Налаштування плеєра"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setLocked((v) => !v)}
              className="w-9 h-9 rounded-full bg-black/50 border border-white/15 flex items-center justify-center text-white cursor-pointer"
              aria-label="Замок"
            >
              {locked ? <Lock className="w-4 h-4 text-rose-400" /> : <Unlock className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Center controls */}
        {!locked && (() => {
          const hasEpNav = Boolean(onEpisodeChange && (prevEp || nextEp));
          return (
            <div
              onClick={(e) => {
                e.stopPropagation();
                bumpOsd();
              }}
              className="flex items-center justify-center gap-6 sm:gap-10 self-center w-fit mx-auto"
            >
              {hasEpNav &&
                (prevEp && onEpisodeChange ? (
                  <button
                    type="button"
                    onClick={() => onEpisodeChange(prevEp.season, prevEp.episode)}
                    className="w-10 h-10 shrink-0 rounded-full bg-black/45 flex items-center justify-center text-white cursor-pointer"
                    aria-label="Попередня серія"
                  >
                    <SkipBack className="w-5 h-5" />
                  </button>
                ) : (
                  <div className="w-10 h-10 shrink-0" aria-hidden="true" />
                ))}
              <button
                type="button"
                onClick={() => seekTo(pos - seekStep)}
                className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
              >
                <RotateCcw className="w-7 h-7" />
                <span className="text-[10px] font-bold">-{seekStep}с</span>
              </button>
              <button
                type="button"
                onClick={togglePlay}
                className="w-16 h-16 rounded-full bg-rose-600 flex items-center justify-center text-white shadow-xl cursor-pointer relative"
              >
                {buffering || switchingStream ? (
                  <Loader2 className="w-8 h-8 animate-spin" />
                ) : playing ? (
                  <Pause className="w-8 h-8 fill-current" />
                ) : (
                  <Play className="w-8 h-8 fill-current ml-1" />
                )}
              </button>
              <button
                type="button"
                onClick={() => seekTo(pos + seekStep)}
                className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
              >
                <RotateCw className="w-7 h-7" />
                <span className="text-[10px] font-bold">+{seekStep}с</span>
              </button>
              {hasEpNav &&
                (nextEp && onEpisodeChange ? (
                  <button
                    type="button"
                    onClick={() => onEpisodeChange(nextEp.season, nextEp.episode)}
                    className="w-10 h-10 shrink-0 rounded-full bg-black/45 flex items-center justify-center text-white cursor-pointer"
                    aria-label="Наступна серія"
                  >
                    <SkipForward className="w-5 h-5" />
                  </button>
                ) : (
                  <div className="w-10 h-10 shrink-0" aria-hidden="true" />
                ))}
            </div>
          );
        })()}

        {/* Bottom bar */}
        {!locked && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              bumpOsd();
            }}
            className="space-y-2"
          >
            <div className="flex items-center gap-3 text-xs font-mono text-zinc-200">
              <span>{fmt(pos)}</span>
              <div className="relative flex-1 h-5 flex items-center">
                <div className="relative w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                  <div
                    className="h-full bg-white/35 absolute left-0 top-1/2 -translate-y-1/2 rounded-full pointer-events-none"
                    style={{ width: `${bufferedPct}%` }}
                  />
                  <div
                    className="h-full bg-rose-500 absolute left-0 top-1/2 -translate-y-1/2 rounded-full pointer-events-none"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div
                  className="w-3.5 h-3.5 rounded-full bg-rose-500 shadow-md ring-2 ring-white/25 absolute top-1/2 -translate-y-1/2 -translate-x-1/2 pointer-events-none"
                  style={{ left: `${progressPct}%` }}
                />
                <input
                  type="range"
                  min={0}
                  max={dur || 100}
                  value={pos}
                  onTouchStart={() => {
                    seekingRef.current = true;
                  }}
                  onTouchEnd={() => {
                    seekingRef.current = false;
                    seekTo(posRef.current);
                  }}
                  onTouchCancel={() => {
                    seekingRef.current = false;
                  }}
                  onMouseDown={() => {
                    seekingRef.current = true;
                  }}
                  onMouseUp={() => {
                    seekingRef.current = false;
                    seekTo(posRef.current);
                  }}
                  onChange={(e) => {
                    const v = Number((e.target as HTMLInputElement).value);
                    posRef.current = v;
                    setPos(v);
                  }}
                  className="absolute inset-0 w-full opacity-0 cursor-pointer"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowRemaining((v) => !v)}
                className="cursor-pointer tabular-nums"
              >
                {showRemaining && dur > 0 ? `-${fmt(Math.max(0, dur - pos))}` : fmt(dur)}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => {
                    setSheetView("quality");
                    setSheetOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white/10 border border-white/15 text-white cursor-pointer"
                >
                  {currentQualityLabel}
                </button>
                {speed !== 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSheetView("speed");
                      setSheetOpen(true);
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-600/25 border border-rose-500/40 text-white cursor-pointer"
                  >
                    {speed}×
                  </button>
                )}
                {boost > 100 && (
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-500/20 border border-amber-500/40 text-amber-200">
                    🔊 {boost}%
                  </span>
                )}
                {sleepLeftSec > 0 && (
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-500/20 border border-indigo-400/40 text-indigo-200">
                    ⏱ {fmt(sleepLeftSec)}
                  </span>
                )}
                {labs.enabled && (
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-500/20 border border-emerald-400/40 text-emerald-200">
                    Labs
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={openSettings}
                className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-white/10 border border-white/15 text-zinc-200 flex items-center gap-1 cursor-pointer shrink-0"
              >
                <SlidersHorizontal className="w-3 h-3" />
                <span>Параметри</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* YouTube-style Settings Bottom Sheet */}
      {sheetOpen && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setSheetOpen(false);
            setSheetView("main");
          }}
          className="fixed inset-0 z-[80] bg-black/60 flex items-end md:items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full md:max-w-md max-h-[80vh] overflow-y-auto rounded-t-3xl md:rounded-3xl bg-zinc-950 border-t md:border border-white/15 p-4 space-y-2 safe-bottom animate-sheet-up"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              {sheetView === "main" ? (
                <h3 className="text-sm font-black text-white">Параметри відтворення</h3>
              ) : (
                <button
                  type="button"
                  onClick={() => setSheetView("main")}
                  className="flex items-center gap-1.5 text-sm font-bold text-white cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Назад</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSheetOpen(false);
                  setSheetView("main");
                }}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {sheetView === "main" && (
              <div className="space-y-1">
                <SheetRow
                  icon={<SlidersHorizontal className="w-4 h-4 text-rose-400" />}
                  label="Якість відео"
                  value={currentQualityLabel}
                  onClick={() => setSheetView("quality")}
                />
                {translators.length > 0 && onTranslatorChange && (
                  <SheetRow
                    icon={<Mic className="w-4 h-4 text-rose-400" />}
                    label="Озвучка"
                    value={activeTranslatorName || "Обрати"}
                    onClick={() => setSheetView("translator")}
                  />
                )}
                {subtitles.length > 0 && (
                  <SheetRow
                    icon={<Subtitles className="w-4 h-4 text-rose-400" />}
                    label="Субтитри"
                    value={activeSubUrl ? "Увімкнено" : "Вимкнено"}
                    onClick={() => setSheetView("subtitles")}
                  />
                )}
                <SheetRow
                  icon={<Gauge className="w-4 h-4 text-rose-400" />}
                  label="Швидкість"
                  value={`${speed}×`}
                  onClick={() => setSheetView("speed")}
                />
                <SheetRow
                  icon={<Volume2 className="w-4 h-4 text-rose-400" />}
                  label="Підсилення звуку"
                  value={`${boost}%`}
                  onClick={() => setSheetView("boost")}
                />
                <SheetRow
                  icon={<Maximize2 className="w-4 h-4 text-rose-400" />}
                  label="Масштаб"
                  value={ASPECT_LABELS[aspect]}
                  onClick={() => setSheetView("aspect")}
                />
                <SheetRow
                  icon={<Clock className="w-4 h-4 text-rose-400" />}
                  label="Таймер сну"
                  value={sleepMin > 0 ? `${sleepMin} хв` : "Вимкнено"}
                  onClick={() => setSheetView("sleep")}
                />
                <SheetRow
                  icon={<Sparkles className="w-4 h-4 text-emerald-400" />}
                  label="Відео (Labs Lite)"
                  value={
                    labsFallbackActive
                      ? "Вимкнено (GPU)"
                      : labs.enabled
                        ? MOBILE_LUT_PRESETS.find((p) => p.id === labs.lutPreset)?.name || labs.lutPreset
                        : "Вимкнено"
                  }
                  onClick={() => setSheetView("labs")}
                />
              </div>
            )}

            {sheetView === "quality" && (
              <div className="space-y-1">
                {hlsHeights.length > 1 ? (
                  <>
                    <OptionRow
                      label="Авто (рекомендовано)"
                      active={selectedMaxHeight === 0}
                      onClick={() => {
                        selectHlsHeight(0);
                        setSheetOpen(false);
                      }}
                    />
                    {hlsHeights.map((h) => (
                      <OptionRow
                        key={h}
                        label={`${h}p`}
                        active={selectedMaxHeight === h}
                        onClick={() => {
                          selectHlsHeight(h);
                          setSheetOpen(false);
                        }}
                      />
                    ))}
                  </>
                ) : null}
                {qualities.length > (hlsHeights.length > 1 ? 1 : 0) &&
                  qualities.map((q) => (
                    <OptionRow
                      key={q.label}
                      label={q.label}
                      active={hlsHeights.length <= 1 && selectedQ?.label === q.label}
                      onClick={() => {
                        setSelectedQ(q);
                        setSelectedMaxHeight(0);
                        if (native) mobilePlatform.player.setVideoQuality(0);
                        setSheetOpen(false);
                      }}
                    />
                  ))}
              </div>
            )}

            {sheetView === "translator" && (
              <div className="space-y-1">
                {translators.map((tr) => (
                  <OptionRow
                    key={tr.id}
                    label={tr.name}
                    active={tr.id === activeTranslatorId}
                    onClick={async () => {
                      setSheetOpen(false);
                      if (tr.id === activeTranslatorId || !onTranslatorChange) return;
                      setSwitchingStream(true);
                      try {
                        await onTranslatorChange(tr, posRef.current);
                      } finally {
                        setSwitchingStream(false);
                      }
                    }}
                  />
                ))}
              </div>
            )}

            {sheetView === "subtitles" && (
              <div className="space-y-1">
                <OptionRow
                  label="Вимкнено"
                  active={!activeSubUrl}
                  onClick={() => {
                    selectSubtitle("");
                    setSheetOpen(false);
                  }}
                />
                {subtitles.map((sub) => (
                  <OptionRow
                    key={sub.url}
                    label={sub.label}
                    active={activeSubUrl === sub.url}
                    onClick={() => {
                      selectSubtitle(sub.url);
                      setSheetOpen(false);
                    }}
                  />
                ))}
              </div>
            )}

            {sheetView === "speed" && (
              <div className="space-y-1">
                {SPEEDS.map((s) => (
                  <OptionRow
                    key={s}
                    label={s === 1 ? "Звичайна (1×)" : `${s}×`}
                    active={speed === s}
                    onClick={() => {
                      selectSpeed(s);
                      setSheetOpen(false);
                    }}
                  />
                ))}
              </div>
            )}

            {sheetView === "boost" && (
              <div className="space-y-1">
                {BOOSTS.map((b) => (
                  <OptionRow
                    key={b}
                    label={b === 100 ? "Звичайна (100%)" : `Підсилення ${b}%`}
                    active={boost === b}
                    onClick={() => {
                      selectBoost(b);
                      setSheetOpen(false);
                    }}
                  />
                ))}
              </div>
            )}

            {sheetView === "aspect" && (
              <div className="space-y-1">
                {(["fit", "zoom", "fill"] as const).map((m) => (
                  <OptionRow
                    key={m}
                    label={ASPECT_LABELS[m]}
                    active={aspect === m}
                    onClick={() => {
                      selectAspect(m);
                      setSheetOpen(false);
                    }}
                  />
                ))}
              </div>
            )}

            {sheetView === "sleep" && (
              <div className="space-y-1">
                {SLEEP_OPTIONS.map((m) => (
                  <OptionRow
                    key={m}
                    label={m === 0 ? "Вимкнено" : `${m} хв`}
                    active={sleepMin === m}
                    onClick={() => {
                      setSleepMin(m);
                      setSheetOpen(false);
                    }}
                  />
                ))}
              </div>
            )}

            {sheetView === "labs" && (
              <div className="space-y-3 pt-1">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={toggleLabsEnabled}
                    className="flex-1 p-3 rounded-xl bg-white/[0.05] border border-white/10 flex items-center justify-between text-xs font-bold text-white cursor-pointer"
                  >
                    <span>Увімкнути Labs Lite (3D LUT + Колір)</span>
                    <span
                      className={`w-9 h-5 rounded-full p-0.5 flex items-center shrink-0 ${
                        labs.enabled ? "bg-emerald-500 justify-end" : "bg-zinc-700 justify-start"
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full bg-white" />
                    </span>
                  </button>
                  {labs.enabled && (
                    <button
                      type="button"
                      onClick={() =>
                        updateLabs({ ...DEFAULT_LABS_CONFIG, enabled: true })
                      }
                      className="px-3 rounded-xl bg-white/10 border border-white/10 text-[11px] font-bold text-zinc-200 cursor-pointer shrink-0"
                    >
                      Скинути
                    </button>
                  )}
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
                              : "bg-white/[0.04] border-white/10 text-zinc-300"
                          }`}
                        >
                          <div className="text-[11px] font-bold">{p.name}</div>
                          <div className="text-[9px] text-zinc-400">{p.subtitle}</div>
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2 text-xs text-zinc-300">
                      <label
                        className={`block space-y-1 ${
                          labs.lutPreset === "none" ? "opacity-45" : ""
                        }`}
                      >
                        <div className="flex justify-between">
                          <span>Інтенсивність LUT</span>
                          <span>
                            {labs.lutPreset === "none" ? "Оберіть пресет" : `${labs.lutIntensity}%`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          disabled={labs.lutPreset === "none"}
                          value={labs.lutIntensity}
                          onChange={(e) =>
                            updateLabs({ lutIntensity: Number((e.target as HTMLInputElement).value) })
                          }
                          className="w-full accent-emerald-500 disabled:cursor-not-allowed"
                        />
                      </label>
                      <label className="block space-y-1">
                        <div className="flex justify-between">
                          <span>Контраст</span>
                          <span>{labs.contrast}</span>
                        </div>
                        <input
                          type="range"
                          min={-30}
                          max={40}
                          value={labs.contrast}
                          onChange={(e) =>
                            updateLabs({ contrast: Number((e.target as HTMLInputElement).value) })
                          }
                          className="w-full accent-emerald-500"
                        />
                      </label>
                      <label className="block space-y-1">
                        <div className="flex justify-between">
                          <span>Насиченість</span>
                          <span>{labs.saturation}</span>
                        </div>
                        <input
                          type="range"
                          min={-40}
                          max={50}
                          value={labs.saturation}
                          onChange={(e) =>
                            updateLabs({ saturation: Number((e.target as HTMLInputElement).value) })
                          }
                          className="w-full accent-emerald-500"
                        />
                      </label>
                      <label className="block space-y-1">
                        <div className="flex justify-between">
                          <span>Теплота</span>
                          <span>{labs.warmth}</span>
                        </div>
                        <input
                          type="range"
                          min={-30}
                          max={30}
                          value={labs.warmth}
                          onChange={(e) =>
                            updateLabs({ warmth: Number((e.target as HTMLInputElement).value) })
                          }
                          className="w-full accent-emerald-500"
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Episodes Drawer */}
      {epDrawerOpen && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            setEpDrawerOpen(false);
          }}
          className="fixed inset-0 z-[80] bg-black/65 flex justify-end"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[82vw] h-full bg-zinc-950 border-l border-white/15 p-4 flex flex-col gap-3 safe-bottom"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white">Серії</h3>
              <button
                type="button"
                onClick={() => setEpDrawerOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {seasons.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-1">
                {seasons.map((s) => {
                  const sNum = parseInt(s.id, 10) || 1;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setDrawerSeason(sNum)}
                      className={`px-3 py-1 rounded-full text-[11px] font-bold whitespace-nowrap cursor-pointer ${
                        drawerSeason === sNum
                          ? "bg-white text-zinc-950"
                          : "bg-white/10 text-zinc-300"
                      }`}
                    >
                      {s.title}
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex-1 overflow-y-auto space-y-1.5 no-scrollbar">
              {drawerEpisodes.map((ep) => {
                const eNum = parseInt(ep.episode_id, 10) || 1;
                const active = drawerSeason === activeSeason && eNum === activeEpisode;
                const epProg = episodeProgress.find(
                  (p) => p.season === drawerSeason && p.episode === eNum
                );
                const pct =
                  epProg && epProg.duration_sec > 0
                    ? Math.min(100, Math.round((epProg.position_sec / epProg.duration_sec) * 100))
                    : 0;
                return (
                  <button
                    key={`${ep.season_id}-${ep.episode_id}`}
                    type="button"
                    onClick={() => {
                      setEpDrawerOpen(false);
                      onEpisodeChange?.(drawerSeason, eNum);
                    }}
                    className={`w-full p-2.5 rounded-xl border text-left space-y-1 cursor-pointer ${
                      active
                        ? "bg-rose-600/20 border-rose-500 text-white"
                        : "bg-white/[0.04] border-white/10 text-zinc-200"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold truncate">{ep.title}</span>
                      {pct >= 90 && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    </div>
                    {pct > 0 && (
                      <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden">
                        <div className="h-full bg-rose-500" style={{ width: `${pct}%` }} />
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const SheetRow: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: string;
  onClick: () => void;
}> = ({ icon, label, value, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 active:bg-white/10 text-left cursor-pointer"
  >
    <span className="flex items-center gap-2.5 text-xs font-semibold text-white">
      {icon}
      <span>{label}</span>
    </span>
    <span className="flex items-center gap-1 text-xs text-zinc-400 max-w-[140px] truncate">
      <span className="truncate">{value}</span>
      <ChevronRight className="w-3.5 h-3.5 shrink-0" />
    </span>
  </button>
);

const OptionRow: React.FC<{
  label: string;
  active: boolean;
  onClick: () => void;
}> = ({ label, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-semibold cursor-pointer ${
      active ? "bg-rose-600/20 text-white" : "text-zinc-300 active:bg-white/10"
    }`}
  >
    <span className="truncate">{label}</span>
    {active && <Check className="w-4 h-4 text-rose-400 shrink-0" />}
  </button>
);
