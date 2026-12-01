import { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, ShieldCheck, X } from "lucide-react";

interface CaptchaBannerProps {
  /** Mirror currently blocked by a Cloudflare challenge, or null to hide. */
  mirror: string | null;
  /** True while the bridge window is being spawned. */
  opening?: boolean;
  onOpen: () => void;
  onDismiss: () => void;
}

interface CaptchaToastProps {
  message: string | null;
}

const hostOf = (url: string): string => url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");

/**
 * Amber glassmorphic strip shown above the content while the active mirror is
 * gated by a Cloudflare / reCAPTCHA challenge. TV-style: the primary action
 * receives focus so Enter/Space (remote OK) opens the Captcha Bridge.
 */
export function CaptchaBanner({ mirror, opening = false, onOpen, onDismiss }: CaptchaBannerProps) {
  const primaryRef = useRef<HTMLButtonElement>(null);

  // Focus the actionable button as soon as the banner appears (spatial/TV UX).
  useEffect(() => {
    if (!mirror) return;
    const timer = window.setTimeout(() => primaryRef.current?.focus(), 120);
    return () => window.clearTimeout(timer);
  }, [mirror]);

  // Escape / Back dismisses the banner without opening the bridge.
  useEffect(() => {
    if (!mirror) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onDismiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mirror, onDismiss]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[45] flex justify-center px-4">
      <AnimatePresence>
        {mirror && (
          <motion.div
            role="alert"
            aria-live="assertive"
            initial={{ opacity: 0, y: 26, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto w-full max-w-2xl flex items-center gap-3 rounded-2xl border border-amber-400/30 bg-amber-500/[0.10] px-4 py-3 text-amber-50 shadow-[0_18px_60px_-16px_rgba(245,158,11,0.45)] backdrop-blur-xl"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-500/15 text-amber-300">
              <AlertTriangle className="h-4 w-4" />
            </span>

            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold tracking-wide text-amber-100">
                Дзеркало вимагає перевірку
              </p>
              <p className="truncate font-mono text-[11px] text-amber-200/70" title={mirror}>
                {hostOf(mirror) || "активне дзеркало"}
              </p>
            </div>

            <button
              ref={primaryRef}
              onClick={onOpen}
              disabled={opening}
              title="Відкрити вікно перевірки Cloudflare / Captcha"
              className="flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-bold text-zinc-950 transition-all hover:bg-amber-400 active:scale-95 cursor-pointer disabled:cursor-wait disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{opening ? "Відкриття…" : "Пройти перевірку"}</span>
            </button>

            <button
              onClick={onDismiss}
              title="Закрити (Esc)"
              aria-label="Закрити банер перевірки"
              className="shrink-0 rounded-lg p-1.5 text-amber-200/60 transition-colors hover:bg-amber-500/15 hover:text-amber-100 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Small auto-dismissing confirmation shown after a solved challenge. */
export function CaptchaToast({ message }: CaptchaToastProps) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[46] flex justify-center px-4">
      <AnimatePresence>
        {message && (
          <motion.div
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 20, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-auto flex items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/[0.12] px-4 py-2.5 text-xs font-semibold text-emerald-100 shadow-[0_14px_44px_-14px_rgba(16,185,129,0.5)] backdrop-blur-xl"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <span>{message}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
