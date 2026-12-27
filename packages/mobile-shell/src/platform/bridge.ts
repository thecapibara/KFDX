import type { HttpAdapter, HttpRequest, HttpResponse } from "@kfdx/tv-core";
import { getMobileShellConfig } from "../config";

export interface MobilePlayerState {
  playing: boolean;
  buffering: boolean;
  positionSec: number;
  durationSec: number;
  bufferedSec: number;
  error?: string;
  ended?: boolean;
}

export interface MobilePlayerTracks {
  heights: number[];
  selectedHeight: number;
  activeHeight: number;
}

export interface MobileOtaProgress {
  status: "downloading" | "installing" | "error";
  progress: number;
  error?: string;
}

export interface MobileDownloadRecord {
  id: string;
  mediaId: string;
  title: string;
  posterUrl: string;
  mediaUrl: string;
  streamUrl: string;
  referer?: string;
  quality: string;
  translatorId?: string;
  translatorName?: string;
  season?: number | null;
  episode?: number | null;
  status: "queued" | "downloading" | "paused" | "completed" | "failed";
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  addedAt: number;
  error?: string;
}

export interface StorageInfo {
  usedBytes: number;
  freeBytes: number;
}

interface NativeMobileBridge {
  httpRequest(payloadJson: string): string;
  httpRequestAsync?(requestId: string, payloadJson: string): void;
  setNetworkConfig?(dohEnabled: boolean, proxyUrl: string): void;
  notifyAppReady(): void;
  play(url: string, referer: string, startSec: number, subtitleUrl: string): void;
  pause(): void;
  resume(): void;
  seek(sec: number): void;
  setSpeed(speed: number): void;
  setAspect(mode: string): void;
  setVideoQuality?(maxHeight: number): void;
  setSubtitle?(url: string): void;
  setAudioBoost?(percent: number): void;
  setVideoEffects?(configJson: string): void;
  stop(): void;
  enterPip(): void;
  setBrightness(value: number): void;
  setVolume(value: number): void;
  setOrientation(mode: "portrait" | "landscape" | "sensor"): void;
  startDownload(payloadJson: string): void;
  pauseDownload(id: string): void;
  resumeDownload(id: string): void;
  removeDownload(id: string): void;
  clearDownloadCache?(): void;
  getDownloads(): string;
  setWifiOnlyDownloads(enabled: boolean): void;
  getStorageInfo(): string;
  openUrl?(url: string): void;
  exitApp?(): void;
  installUpdateApk?(url: string): void;
}

declare global {
  interface Window {
    KFDXMobile?: NativeMobileBridge;
    __kfdxMobileHttpCallback?: (requestId: string, responseJson: string) => void;
  }
}

const getBridge = (): NativeMobileBridge | undefined =>
  typeof window !== "undefined" ? window.KFDXMobile : undefined;

export const isNativeAndroidMobile = (): boolean => Boolean(getBridge());

const pendingHttp = new Map<
  string,
  { resolve: (res: HttpResponse) => void; reject: (err: Error) => void; timer: number }
>();
let httpSeq = 0;

function ensureHttpCallback(): void {
  if (typeof window === "undefined" || window.__kfdxMobileHttpCallback) return;
  window.__kfdxMobileHttpCallback = (requestId: string, responseJson: string) => {
    const entry = pendingHttp.get(requestId);
    if (!entry) return;
    pendingHttp.delete(requestId);
    window.clearTimeout(entry.timer);
    try {
      const parsed = JSON.parse(responseJson) as {
        status: number;
        ok: boolean;
        url: string;
        body: string;
        dohBypass?: boolean;
        error?: string;
      };
      if (parsed.error && parsed.status === 0) {
        entry.reject(new Error(parsed.error));
      } else {
        entry.resolve({
          status: parsed.status,
          ok: parsed.ok,
          finalUrl: parsed.url || "",
          text: parsed.body || "",
          dohBypass: Boolean(parsed.dohBypass),
        });
      }
    } catch (err) {
      entry.reject(err instanceof Error ? err : new Error("Invalid bridge JSON"));
    }
  };
}

const httpAdapter: HttpAdapter = {
  get supportsCustomHeaders(): boolean {
    return Boolean(getBridge());
  },
  get supportsDoh(): boolean {
    return Boolean(getBridge());
  },
  async request(req: HttpRequest): Promise<HttpResponse> {
    const bridge = getBridge();
    if (bridge) {
      const timeoutMs = req.timeoutMs || 12000;
      const payload = JSON.stringify({
        url: req.url,
        method: req.method || "GET",
        headers: req.headers || {},
        body: req.body || null,
        timeoutMs,
      });

      if (bridge.httpRequestAsync) {
        ensureHttpCallback();
        const reqId = `m_${Date.now()}_${++httpSeq}`;
        const clampedTimeoutMs = Math.min(45000, Math.max(2000, timeoutMs));
        return new Promise<HttpResponse>((resolve, reject) => {
          const timer = window.setTimeout(() => {
            pendingHttp.delete(reqId);
            reject(new Error(`Timeout (${Math.round(clampedTimeoutMs / 1000)}s)`));
          }, clampedTimeoutMs + 1500);
          pendingHttp.set(reqId, { resolve, reject, timer });
          try {
            bridge.httpRequestAsync!(reqId, payload);
          } catch (err) {
            pendingHttp.delete(reqId);
            window.clearTimeout(timer);
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      }

      const raw = bridge.httpRequest(payload);
      let parsed: {
        status: number;
        ok: boolean;
        url: string;
        body: string;
        dohBypass?: boolean;
        error?: string;
      };
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error("Invalid native HTTP response");
      }
      if (parsed.error && parsed.status === 0) {
        throw new Error(parsed.error);
      }
      return {
        status: parsed.status,
        ok: parsed.ok,
        finalUrl: parsed.url || req.url,
        text: parsed.body || "",
        dohBypass: Boolean(parsed.dohBypass),
      };
    }

    // Browser dev fallback through Vite proxy
    const proxyPath = getMobileShellConfig().devProxyPath || "/__kfdx_proxy";
    const targetUrl = `${proxyPath}?url=${encodeURIComponent(req.url)}`;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), req.timeoutMs || 12000);
    try {
      const res = await fetch(targetUrl, {
        method: req.method || "GET",
        headers: req.headers,
        body: req.body,
        signal: controller.signal,
      });
      const text = await res.text();
      return {
        status: res.status,
        ok: res.ok,
        finalUrl: req.url,
        text,
      };
    } finally {
      window.clearTimeout(timer);
    }
  },
};

export const mobilePlatform = {
  http: httpAdapter,

  notifyAppReady(): void {
    try {
      getBridge()?.notifyAppReady();
    } catch {}
  },

  app: {
    exit(): void {
      try {
        getBridge()?.exitApp?.();
      } catch {}
    },
    openUrl(url: string): void {
      const bridge = getBridge();
      if (bridge?.openUrl) {
        bridge.openUrl(url);
      } else if (typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    },
    installUpdateApk(url: string): void {
      const bridge = getBridge();
      if (bridge?.installUpdateApk) {
        bridge.installUpdateApk(url);
      } else {
        this.openUrl(url);
      }
    },
    onOtaProgress(handler: (p: MobileOtaProgress) => void): () => void {
      const listener = (e: Event) => {
        const detail = (e as CustomEvent<MobileOtaProgress>).detail;
        if (detail) handler(detail);
      };
      window.addEventListener("kfdx-mobile-ota-progress", listener);
      return () => window.removeEventListener("kfdx-mobile-ota-progress", listener);
    },
    setNetworkConfig(dohEnabled: boolean, proxyUrl: string): void {
      try {
        getBridge()?.setNetworkConfig?.(dohEnabled, proxyUrl);
      } catch {}
    },
  },

  player: {
    play(url: string, referer = "", startSec = 0, subtitleUrl = ""): void {
      getBridge()?.play(url, referer, startSec, subtitleUrl);
    },
    pause(): void {
      getBridge()?.pause();
    },
    resume(): void {
      getBridge()?.resume();
    },
    seek(sec: number): void {
      getBridge()?.seek(sec);
    },
    setSpeed(speed: number): void {
      getBridge()?.setSpeed(speed);
    },
    setAspect(mode: "fit" | "fill" | "zoom"): void {
      getBridge()?.setAspect(mode);
    },
    setVideoQuality(maxHeight: number): void {
      getBridge()?.setVideoQuality?.(maxHeight);
    },
    setSubtitle(url: string): void {
      getBridge()?.setSubtitle?.(url);
    },
    setAudioBoost(percent: number): void {
      getBridge()?.setAudioBoost?.(percent);
    },
    setVideoEffects(configJson: string): void {
      getBridge()?.setVideoEffects?.(configJson);
    },
    stop(): void {
      getBridge()?.stop();
    },
    enterPip(): void {
      getBridge()?.enterPip();
    },
    setBrightness(value: number): void {
      getBridge()?.setBrightness(value);
    },
    setVolume(value: number): void {
      getBridge()?.setVolume(value);
    },
    setOrientation(mode: "portrait" | "landscape" | "sensor"): void {
      getBridge()?.setOrientation(mode);
    },
    onState(handler: (state: MobilePlayerState) => void): () => void {
      const listener = (e: Event) => {
        const detail = (e as CustomEvent<MobilePlayerState>).detail;
        if (detail) handler(detail);
      };
      window.addEventListener("kfdx-mobile-player-state", listener);
      return () => window.removeEventListener("kfdx-mobile-player-state", listener);
    },
    onTracks(handler: (tracks: MobilePlayerTracks) => void): () => void {
      const listener = (e: Event) => {
        const detail = (e as CustomEvent<MobilePlayerTracks>).detail;
        if (detail) handler(detail);
      };
      window.addEventListener("kfdx-mobile-player-tracks", listener);
      return () => window.removeEventListener("kfdx-mobile-player-tracks", listener);
    },
  },

  downloads: {
    start(item: MobileDownloadRecord): void {
      getBridge()?.startDownload(JSON.stringify(item));
    },
    pause(id: string): void {
      getBridge()?.pauseDownload(id);
    },
    resume(id: string): void {
      getBridge()?.resumeDownload(id);
    },
    remove(id: string): void {
      getBridge()?.removeDownload(id);
    },
    clearCache(): void {
      getBridge()?.clearDownloadCache?.();
    },
    getAll(): MobileDownloadRecord[] {
      const bridge = getBridge();
      if (!bridge) return [];
      try {
        const parsed = JSON.parse(bridge.getDownloads());
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    },
    setWifiOnly(enabled: boolean): void {
      getBridge()?.setWifiOnlyDownloads(enabled);
    },
    getStorageInfo(): StorageInfo {
      const bridge = getBridge();
      if (!bridge) return { usedBytes: 0, freeBytes: 0 };
      try {
        return JSON.parse(bridge.getStorageInfo()) as StorageInfo;
      } catch {
        return { usedBytes: 0, freeBytes: 0 };
      }
    },
    onUpdate(handler: (items: MobileDownloadRecord[]) => void): () => void {
      const listener = (e: Event) => {
        const detail = (e as CustomEvent<MobileDownloadRecord[]>).detail;
        if (Array.isArray(detail)) handler(detail);
      };
      window.addEventListener("kfdx-mobile-downloads-update", listener);
      return () => window.removeEventListener("kfdx-mobile-downloads-update", listener);
    },
  },

  onBack(handler: () => void): () => void {
    return registerBackHandler(handler);
  },
};

const backHandlers: Array<() => void> = [];
let backListenerBound = false;

function registerBackHandler(handler: () => void): () => void {
  if (!backListenerBound && typeof window !== "undefined") {
    backListenerBound = true;
    window.addEventListener("kfdx-mobile-back", () => {
      const top = backHandlers[backHandlers.length - 1];
      if (top) top();
    });
  }
  backHandlers.push(handler);
  return () => {
    const idx = backHandlers.lastIndexOf(handler);
    if (idx >= 0) backHandlers.splice(idx, 1);
  };
}
