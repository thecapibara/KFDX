import { useCallback, useEffect, useRef, useState } from "react";
import type { MirrorStatus } from "../types";
import { api } from "../services/api";

/**
 * Frontend side of the Captcha Bridge (see docs/SPEC.md §2.2/§5).
 *
 * Rust emits three events (src-tauri/src/lib.rs, commands/mod.rs):
 *  - `captcha-required`      `{ mirror: string }`
 *  - `captcha-solved`        `{ mirror: string, cookies_count: number }`
 *  - `mirror-status-updated` `MirrorStatus`
 *
 * The hook keeps the banner state ("mirror currently blocked by Cloudflare"),
 * opens the bridge window through the existing `open_captcha_window` command,
 * and surfaces a short-lived success toast after a solved challenge.
 */

export interface CaptchaRequiredPayload {
  mirror: string;
}

export interface CaptchaSolvedPayload {
  mirror: string;
  cookies_count: number;
}

interface UseCaptchaBridgeOptions {
  /** Currently active mirror (settings.active_mirror). */
  activeMirror?: string | null;
  /** Called for `mirror-status-updated` events that belong to the active mirror. */
  onMirrorStatus?: (status: MirrorStatus) => void;
  /** Called once a challenge has been solved (e.g. to retry a failed catalog load). */
  onCaptchaSolved?: () => void;
}

export interface CaptchaBridgeApi {
  /** Mirror that currently requires verification, or null when no banner is shown. */
  captchaMirror: string | null;
  /** True while the bridge window is being spawned. */
  captchaOpening: boolean;
  /** Success toast text (auto-dismisses), or null. */
  toast: string | null;
  dismissCaptcha: () => void;
  openCaptcha: () => Promise<void>;
  showToast: (text: string) => void;
}

const TOAST_TIMEOUT_MS = 3600;

const isTauriEnv = (): boolean =>
  typeof window !== "undefined" &&
  Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

/** Mirrors are compared by host, ignoring scheme/`www.`/trailing slashes/case. */
const normalizeMirror = (url?: string | null): string =>
  (url || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\/+$/, "");

export function useCaptchaBridge({
  activeMirror,
  onMirrorStatus,
  onCaptchaSolved,
}: UseCaptchaBridgeOptions = {}): CaptchaBridgeApi {
  const [captchaMirror, setCaptchaMirror] = useState<string | null>(null);
  const [captchaOpening, setCaptchaOpening] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Keep the latest props in refs so the Tauri listeners subscribe only once.
  const activeMirrorRef = useRef<string | null | undefined>(activeMirror);
  const onMirrorStatusRef = useRef(onMirrorStatus);
  const onCaptchaSolvedRef = useRef(onCaptchaSolved);
  const toastTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    activeMirrorRef.current = activeMirror;
  }, [activeMirror]);
  useEffect(() => {
    onMirrorStatusRef.current = onMirrorStatus;
  }, [onMirrorStatus]);
  useEffect(() => {
    onCaptchaSolvedRef.current = onCaptchaSolved;
  }, [onCaptchaSolved]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== undefined) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current !== undefined) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(text);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = undefined;
    }, TOAST_TIMEOUT_MS);
  }, []);

  const dismissCaptcha = useCallback(() => setCaptchaMirror(null), []);

  const openCaptcha = useCallback(async () => {
    const target = captchaMirror || activeMirrorRef.current || undefined;
    setCaptchaOpening(true);
    try {
      await api.openCaptchaWindow(target);
    } catch (err) {
      console.error("Failed to open captcha window:", err);
      showToast("Не вдалося відкрити вікно перевірки");
    } finally {
      setCaptchaOpening(false);
    }
  }, [captchaMirror, showToast]);

  // Subscribe to the backend captcha / mirror events.
  useEffect(() => {
    if (!isTauriEnv()) return;

    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const addUnlistener = (unlisten: () => void) => {
      if (disposed) {
        unlisten();
        return;
      }
      unlisteners.push(unlisten);
    };

    import("@tauri-apps/api/event")
      .then(({ listen }) => {
        if (disposed) return;

        Promise.all([
          listen<CaptchaRequiredPayload>("captcha-required", (event) => {
            const active = normalizeMirror(activeMirrorRef.current);
            const mirror = event.payload?.mirror || activeMirrorRef.current || "";
            // A challenge on an inactive mirror should not hijack the UI.
            if (active && mirror && normalizeMirror(mirror) !== active) return;
            setCaptchaMirror(mirror || activeMirrorRef.current || "");
          }),

          listen<CaptchaSolvedPayload>("captcha-solved", (event) => {
            const active = normalizeMirror(activeMirrorRef.current);
            const mirror = normalizeMirror(event.payload?.mirror);
            const solvedCount = event.payload?.cookies_count ?? 0;

            setCaptchaMirror((current) => {
              if (!current) return current;
              if (mirror && normalizeMirror(current) !== mirror) return current;
              return null;
            });

            if (!active || !mirror || mirror === active) {
              showToast(
                solvedCount > 0
                  ? `Captcha пройдено ✓ (${solvedCount} cookie)`
                  : "Captcha пройдено ✓"
              );
              onCaptchaSolvedRef.current?.();
            }
          }),

          listen<MirrorStatus>("mirror-status-updated", (event) => {
            const status = event.payload;
            if (!status?.mirror_url) return;
            const active = normalizeMirror(activeMirrorRef.current);
            if (active && normalizeMirror(status.mirror_url) !== active) return;
            onMirrorStatusRef.current?.(status);
          }),
        ])
          .then((fns) => fns.forEach(addUnlistener))
          .catch((err) => console.warn("Failed to subscribe to captcha events:", err));
      })
      .catch((err) => console.warn("Tauri event module unavailable:", err));

    return () => {
      disposed = true;
      unlisteners.forEach((unlisten) => {
        try {
          unlisten();
        } catch {}
      });
    };
  }, [showToast]);

  return {
    captchaMirror,
    captchaOpening,
    toast,
    dismissCaptcha,
    openCaptcha,
    showToast,
  };
}
