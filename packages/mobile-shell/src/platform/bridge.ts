import type { HttpAdapter, HttpRequest, HttpResponse } from "@kfdx/tv-core";

export interface MobilePlayerState {
  playing: boolean;
  buffering: boolean;
  positionSec: number;
  durationSec: number;
  bufferedSec: number;
  error?: string;
  ended?: boolean;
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
  notifyAppReady(): void;
  play(url: string, referer: string, startSec: number, subtitleUrl: string): void;
  pause(): void;
  resume(): void;
  seek(sec: number): void;
  setSpeed(speed: number): void;
  setAspect(mode: string): void;
  stop(): void;
  enterPip(): void;
  setBrightness(value: number): void;
  setVolume(value: number): void;
  setOrientation(mode: "portrait" | "landscape" | "sensor"): void;
  startDownload(payloadJson: string): void;
  pauseDownload(id: string): void;
  resumeDownload(id: string): void;
  removeDownload(id: string): void;
  getDownloads(): string;
  setWifiOnlyDownloads(enabled: boolean): void;
  getStorageInfo(): string;
}

declare global {
  interface Window {
    KFDXMobile?: NativeMobileBridge;
  }
}

const getBridge = (): NativeMobileBridge | undefined =>
  typeof window !== "undefined" ? window.KFDXMobile : undefined;

export const isNativeAndroidMobile = (): boolean => Boolean(getBridge());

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
      const raw = bridge.httpRequest(
        JSON.stringify({
          url: req.url,
          method: req.method || "GET",
          headers: req.headers || {},
          body: req.body || null,
          timeoutMs: req.timeoutMs || 12000,
        })
      );
      const parsed = JSON.parse(raw) as {
        status: number;
        ok: boolean;
        url: string;
        body: string;
        error?: string;
      };
      if (parsed.error && parsed.status === 0) {
        throw new Error(parsed.error);
      }
      return {
        status: parsed.status,
        ok: parsed.ok,
        url: parsed.url || req.url,
        headers: {},
        text: parsed.body || "",
      };
    }

    // Browser dev fallback through Vite proxy
    const targetUrl = `/__udx_proxy?url=${encodeURIComponent(req.url)}`;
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
        url: req.url,
        headers: {},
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
    const listener = () => handler();
    window.addEventListener("kfdx-mobile-back", listener);
    return () => window.removeEventListener("kfdx-mobile-back", listener);
  },
};
