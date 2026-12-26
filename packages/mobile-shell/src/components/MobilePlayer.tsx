import React, { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import {
  ArrowLeft,
  Lock,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Sun,
  Unlock,
  Volume2,
} from "lucide-react";
import type { StreamQuality } from "@kfdx/tv-core";
import { isNativeAndroidMobile, mobilePlatform } from "../platform/bridge";

interface MobilePlayerProps {
  title: string;
  subtitle?: string;
  qualities: StreamQuality[];
  referer?: string;
  initialPositionSec?: number;
  onSaveProgress?: (posSec: number, durSec: number) => void;
  onClose: () => void;
}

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

export const MobilePlayer: React.FC<MobilePlayerProps> = ({
  title,
  subtitle,
  qualities,
  referer = "",
  initialPositionSec = 0,
  onSaveProgress,
  onClose,
}) => {
  const native = isNativeAndroidMobile();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [selectedQ, setSelectedQ] = useState<StreamQuality>(qualities[0]);
  const [playing, setPlaying] = useState(true);
  const [pos, setPos] = useState(initialPositionSec);
  const [dur, setDur] = useState(0);
  const [osd, setOsd] = useState(true);
  const [osdTick, setOsdTick] = useState(0);
  const [locked, setLocked] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [aspect, setAspect] = useState<"fit" | "fill" | "zoom">("fit");
  const [gestureLabel, setGestureLabel] = useState<string | null>(null);
  const [playerError, setPlayerError] = useState<string | null>(null);
  const onSaveProgressRef = useRef(onSaveProgress);
  onSaveProgressRef.current = onSaveProgress;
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
  const bumpOsd = () => {
    setOsd(true);
    setOsdTick((t) => t + 1);
  };

  useEffect(() => {
    if (native) {
      document.documentElement.classList.add("kfdx-external-video");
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
  }, [native]);

  useEffect(() => {
    if (!osd || !playing || locked) return;
    const timer = window.setTimeout(() => setOsd(false), 3500);
    return () => window.clearTimeout(timer);
  }, [osd, playing, locked, osdTick]);

  // Native ExoPlayer playback
  useEffect(() => {
    if (!native || !streamUrl) return;
    setPlayerError(null);
    mobilePlatform.player.play(streamUrl, referer, posRef.current, "");
    const off = mobilePlatform.player.onState((st) => {
      setPlaying(st.playing);
      if (!seekingRef.current) {
        setPos(st.positionSec);
      }
      setDur(st.durationSec);
      posRef.current = st.positionSec;
      durRef.current = st.durationSec;
      if (st.error) {
        setPlayerError(st.error);
      }
      if (st.durationSec > 0 && onSaveProgressRef.current) {
        const now = Date.now();
        if (now - lastSaveAtRef.current >= 5000) {
          lastSaveAtRef.current = now;
          onSaveProgressRef.current(st.positionSec, st.durationSec);
        }
      }
    });
    return off;
  }, [native, streamUrl, referer]);

  // Browser fallback via hls.js
  useEffect(() => {
    if (native || !videoRef.current || !streamUrl) return;
    const video = videoRef.current;
    let hls: Hls | null = null;
    if (streamUrl.includes(".m3u8") && Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (initialPositionSec > 0) video.currentTime = initialPositionSec;
        video.play().catch(() => {});
      });
    } else {
      video.src = streamUrl;
      if (initialPositionSec > 0) video.currentTime = initialPositionSec;
      video.play().catch(() => {});
    }
    return () => {
      hls?.destroy();
    };
  }, [native, streamUrl, initialPositionSec]);

  // Back button exits player immediately (unless screen is locked)
  useEffect(() => {
    return mobilePlatform.onBack(() => {
      if (locked) {
        setOsd(true);
        return;
      }
      onClose();
    });
  }, [locked, onClose]);

  const seekTo = (sec: number) => {
    const target = Math.max(0, Math.min(dur || sec, sec));
    setPos(target);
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
  };

  const cycleSpeed = () => {
    const speeds = [1, 1.25, 1.5, 2];
    const next = speeds[(speeds.indexOf(speed) + 1) % speeds.length];
    setSpeed(next);
    if (native) mobilePlatform.player.setSpeed(next);
    else if (videoRef.current) videoRef.current.playbackRate = next;
  };

  const ASPECT_LABELS: Record<"fit" | "zoom" | "fill", string> = {
    fit: "Вписати",
    zoom: "Зум",
    fill: "Розтягти",
  };

  const cycleAspect = () => {
    const modes: Array<"fit" | "zoom" | "fill"> = ["fit", "zoom", "fill"];
    const next = modes[(modes.indexOf(aspect) + 1) % modes.length];
    setAspect(next);
    if (native) mobilePlatform.player.setAspect(next);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (locked || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input")) return;
    const t = e.touches[0];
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
      const delta = side === "left" ? -10 : 10;
      seekTo(pos + delta);
      setGestureLabel(delta < 0 ? "↺ -10 с" : "↻ +10 с");
      window.setTimeout(() => setGestureLabel(null), 650);
      lastTapRef.current = null;
    } else {
      lastTapRef.current = { time: now, side };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    if (locked || !start || e.touches.length !== 1) return;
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

  return (
    <div
      className={`fixed inset-0 z-[70] select-none overflow-hidden ${native ? "bg-transparent" : "bg-black"}`}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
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
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            setPos(v.currentTime);
            setDur(v.duration || 0);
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
          className={`w-full h-full ${
            aspect === "zoom" ? "object-cover" : aspect === "fill" ? "object-fill" : "object-contain"
          }`}
        />
      )}

      {playerError && (
        <div className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 px-5 py-3 rounded-2xl bg-rose-950/90 border border-rose-500/40 text-xs font-semibold text-rose-100 max-w-xs text-center z-20">
          {playerError}
        </div>
      )}

      {gestureLabel && (
        <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-black/75 border border-white/15 text-sm font-bold text-white flex items-center gap-2 z-20">
          {gestureLabel.startsWith("Яскр") && <Sun className="w-4 h-4 text-amber-300" />}
          {gestureLabel.startsWith("Гучн") && <Volume2 className="w-4 h-4 text-rose-400" />}
          <span>{gestureLabel}</span>
        </div>
      )}

      {/* OSD */}
      <div
        className={`absolute inset-0 flex flex-col justify-between px-6 py-4 bg-gradient-to-b from-black/75 via-transparent to-black/85 transition-opacity duration-200 ${
          osd ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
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
            className="flex items-center gap-2"
          >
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

        {!locked && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              bumpOsd();
            }}
            className="flex items-center justify-center gap-10 self-center w-fit mx-auto"
          >
            <button
              type="button"
              onClick={() => seekTo(pos - 10)}
              className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
            >
              <RotateCcw className="w-7 h-7" />
              <span className="text-[10px] font-bold">-10с</span>
            </button>
            <button
              type="button"
              onClick={togglePlay}
              className="w-16 h-16 rounded-full bg-rose-600 flex items-center justify-center text-white shadow-xl cursor-pointer"
            >
              {playing ? <Pause className="w-8 h-8 fill-current" /> : <Play className="w-8 h-8 fill-current ml-1" />}
            </button>
            <button
              type="button"
              onClick={() => seekTo(pos + 10)}
              className="flex flex-col items-center gap-0.5 text-white cursor-pointer"
            >
              <RotateCw className="w-7 h-7" />
              <span className="text-[10px] font-bold">+10с</span>
            </button>
          </div>
        )}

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
                }}
                onMouseDown={() => {
                  seekingRef.current = true;
                }}
                onMouseUp={() => {
                  seekingRef.current = false;
                }}
                onChange={(e) => seekTo(Number((e.target as HTMLInputElement).value))}
                className="flex-1 accent-rose-500 h-1.5"
              />
              <span>{fmt(dur)}</span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
              {qualities.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => setSelectedQ(q)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                    selectedQ?.label === q.label
                      ? "bg-rose-600/30 border-rose-500 text-white"
                      : "bg-white/10 border-white/15 text-zinc-200"
                  }`}
                >
                  {q.label}
                </button>
              ))}
              <button
                type="button"
                onClick={cycleSpeed}
                className="px-3 py-1 rounded-lg text-xs font-bold bg-white/10 border border-white/15 text-zinc-200 cursor-pointer"
              >
                {speed}×
              </button>
              <button
                type="button"
                onClick={cycleAspect}
                className="px-3 py-1 rounded-lg text-xs font-bold bg-white/10 border border-white/15 text-zinc-200 flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Maximize2 className="w-3 h-3" />
                <span>{ASPECT_LABELS[aspect]}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
