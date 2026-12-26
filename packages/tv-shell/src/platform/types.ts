export type { HttpRequest, HttpResponse, HttpAdapter } from "@kfdx/tv-core";

export type PlatformKind = "android-tv" | "tizen" | "webos" | "web";

export type AudioSoundKey = "startup" | "hover" | "modal_open" | "button_click" | "back";

export interface AudioAdapter {
  play(key: AudioSoundKey, volume?: number): void;
  preload(): void;
}

export interface SubtitleItem {
  label: string;
  url: string;
}

export interface PlayerLoadOptions {
  url: string;
  fallbackUrl?: string | null;
  title?: string;
  subtitleText?: string;
  startSec?: number;
  subtitles?: SubtitleItem[];
  initialSubtitleUrl?: string | null;
  headers?: Record<string, string>;
}

export interface PlayerCallbacks {
  onReady?: (durationSec: number) => void;
  onTimeUpdate?: (currentSec: number, durationSec: number, bufferedSec: number) => void;
  onStateChange?: (state: "loading" | "playing" | "paused" | "buffering" | "ended") => void;
  onError?: (message: string) => void;
  onResolution?: (width: number, height: number) => void;
}

export type AspectMode = "fit" | "fill" | "stretch";

export interface PlayerAdapter {
  readonly kind: "android-exo" | "tizen-avplay" | "webos-native" | "html5-hls";
  readonly isExternalSurface: boolean;
  attachVideoElement?(video: HTMLVideoElement | null): void;
  load(opts: PlayerLoadOptions, callbacks: PlayerCallbacks): Promise<void>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setPlaybackRate(rate: number): void;
  setVolume(volume01: number): void;
  setMuted(muted: boolean): void;
  setAspectMode?(mode: AspectMode): void;
  setAudioBoost?(percent: number): void;
  setSubtitle?(url: string | null): void;
  destroy(): void;
}

/** Native Android TV Kotlin WebView bridge (`window.RDXAndroid`) */
export interface RDXAndroidBridge {
  httpRequestAsync?(requestId: string, payloadJson: string): void;
  playSound?(key: string): void;
  playerOpen?(payloadJson: string): void;
  playerPlay?(): void;
  playerPause?(): void;
  playerSeek?(seconds: number): void;
  playerSetSpeed?(rate: number): void;
  playerSetAspectMode?(mode: string): void;
  playerSetAudioBoost?(percent: number): void;
  playerSetSubtitle?(url: string): void;
  playerClose?(): void;
  exitApp?(): void;
}

/** Samsung Tizen WebAPIs (`window.webapis.avplay`) */
export interface TizenAvPlay {
  open(url: string): void;
  close(): void;
  prepareAsync(onSuccess: () => void, onError: (err: unknown) => void): void;
  play(): void;
  pause(): void;
  stop(): void;
  seekTo(ms: number, onSuccess?: () => void, onError?: (err: unknown) => void): void;
  setSpeed(speed: number): void;
  setDisplayRect(x: number, y: number, w: number, h: number): void;
  setDisplayMethod(method: string): void;
  setListener(listener: Record<string, (...args: unknown[]) => void>): void;
  getDuration(): number;
  getCurrentTime(): number;
  getState(): string;
  suspend?(): void;
  restore?(url?: string, resumeTime?: number, prepare?: boolean): void;
  setExternalSubtitlePath?(path: string): void;
  setSilentSubtitle?(silent: boolean): void;
}

/** LG webOS Luna service (`window.webOS`) */
export interface WebOSGlobal {
  platformBack?(): void;
  service?: {
    request(
      uri: string,
      params: {
        method: string;
        parameters?: Record<string, unknown>;
        onSuccess?: (res: Record<string, unknown>) => void;
        onFailure?: (err: Record<string, unknown>) => void;
      }
    ): void;
  };
}

declare global {
  interface Window {
    RDXAndroid?: RDXAndroidBridge;
    __rdxAndroidHttpCallback?: (requestId: string, responseJson: string) => void;
    __rdxAndroidPlayerEvent?: (eventJson: string) => void;
    webapis?: { avplay?: TizenAvPlay };
    tizen?: {
      tvinputdevice?: { registerKey(key: string): void; registerKeyBatch?(keys: string[]): void };
      ApplicationControl?: new (operation: string) => unknown;
      application?: {
        getCurrentApplication(): { exit(): void; appInfo?: { packageId?: string } };
        launchAppControl?(
          appControl: unknown,
          id: string | null,
          onSuccess?: () => void,
          onError?: (err: unknown) => void
        ): void;
      };
    };
    webOS?: WebOSGlobal;
  }
}
