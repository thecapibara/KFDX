import React, { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { CameraOff, Keyboard, X } from "lucide-react";
import { parseSyncQr, type ParsedSyncQr } from "@kfdx/sync-core";
import { mobilePlatform } from "../platform/bridge";

interface MobileQrScannerProps {
  title?: string;
  subtitle?: string;
  placeholder?: string;
  onResult: (parsed: ParsedSyncQr) => void;
  onClose: () => void;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>;
}

export const MobileQrScanner: React.FC<MobileQrScannerProps> = ({
  title = "Сканувати QR-код",
  subtitle = "Наведіть камеру на QR або введіть код вручну",
  placeholder = "PIN (K7M9P2) або код XXXX-XXXX-XXXX-XXXX",
  onResult,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [camError, setCamError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [manual, setManual] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);

  useEffect(() => {
    return mobilePlatform.onBack(() => onCloseRef.current());
  }, []);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const stopTracks = () => {
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        stream = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };

    const handleRaw = (raw: string) => {
      const parsed = parseSyncQr(raw);
      if (parsed && !cancelled) {
        cancelled = true;
        onResultRef.current(parsed);
      }
    };

    const start = async () => {
      setCamError(null);
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setCamError("Камера недоступна в цьому браузері. Введіть код вручну нижче.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stopTracks();
          return;
        }
        const video = videoRef.current;
        if (!video) {
          stopTracks();
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        if (cancelled) {
          stopTracks();
          return;
        }

        const DetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
          }
        ).BarcodeDetector;
        let detector: BarcodeDetectorLike | null = null;
        if (DetectorCtor) {
          try {
            detector = new DetectorCtor({ formats: ["qr_code"] });
          } catch {
            detector = null;
          }
        }

        const scanOnce = async () => {
          if (cancelled) return;
          const v = videoRef.current;
          if (v && v.readyState >= 2) {
            let detectorWorked = false;
            if (detector) {
              try {
                const hits = await detector.detect(v);
                detectorWorked = true;
                const val = hits[0]?.rawValue;
                if (val) {
                  handleRaw(val);
                  return;
                }
              } catch {
                detector = null;
              }
            }

            if (!detectorWorked && !cancelled) {
              const canvas = canvasRef.current;
              if (canvas) {
                const srcW = v.videoWidth || 320;
                const srcH = v.videoHeight || 240;
                const scale = srcW > 640 ? 640 / srcW : 1;
                const w = Math.max(160, Math.round(srcW * scale));
                const h = Math.max(120, Math.round(srcH * scale));
                if (canvas.width !== w || canvas.height !== h) {
                  canvas.width = w;
                  canvas.height = h;
                }
                const ctx = canvas.getContext("2d", { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(v, 0, 0, w, h);
                  const img = ctx.getImageData(0, 0, w, h);
                  const code = jsQR(img.data, img.width, img.height, {
                    inversionAttempts: "dontInvert",
                  });
                  if (code?.data) {
                    handleRaw(code.data);
                    return;
                  }
                }
              }
            }
          }
          if (!cancelled) {
            timer = setTimeout(scanOnce, 280);
          }
        };

        timer = setTimeout(scanOnce, 200);
      } catch {
        stopTracks();
        if (!cancelled) {
          setCamError("Немає доступу до камери. Дозвольте камеру або введіть код вручну.");
        }
      }
    };

    start();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stopTracks();
    };
  }, [retryKey]);

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSyncQr(manual.trim());
    if (!parsed) {
      setInputError("Введіть 6-символьний PIN або 16-символьний код синхронізації");
      return;
    }
    setInputError(null);
    onResult(parsed);
  };

  return (
    <div className="fixed inset-0 z-[90] bg-black flex flex-col justify-between">
      {/* Header */}
      <div className="relative z-10 flex items-center justify-between px-4 pt-4 pb-3 bg-gradient-to-b from-black/90 to-transparent safe-top">
        <div>
          <div className="text-base font-black text-white">{title}</div>
          <div className="text-xs text-zinc-400">{subtitle}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="w-9 h-9 rounded-full bg-white/15 border border-white/15 flex items-center justify-center text-white cursor-pointer"
          aria-label="Закрити сканер"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Camera viewfinder */}
      <div className="relative flex-1 flex items-center justify-center overflow-hidden">
        {!camError ? (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="absolute inset-0 w-full h-full object-cover"
            />
            <canvas ref={canvasRef} className="hidden" />
            <div className="relative w-64 h-64 pointer-events-none">
              <div className="absolute top-0 left-0 w-8 h-8 border-t-4 border-l-4 border-rose-500 rounded-tl-xl" />
              <div className="absolute top-0 right-0 w-8 h-8 border-t-4 border-r-4 border-rose-500 rounded-tr-xl" />
              <div className="absolute bottom-0 left-0 w-8 h-8 border-b-4 border-l-4 border-rose-500 rounded-bl-xl" />
              <div className="absolute bottom-0 right-0 w-8 h-8 border-b-4 border-r-4 border-rose-500 rounded-br-xl" />
            </div>
          </>
        ) : (
          <div className="px-8 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-white/10 flex items-center justify-center mx-auto text-zinc-400">
              <CameraOff className="w-7 h-7" />
            </div>
            <div className="text-sm text-zinc-300 max-w-xs mx-auto">{camError}</div>
            <button
              type="button"
              onClick={() => setRetryKey((k) => k + 1)}
              className="px-4 py-2 rounded-xl bg-white/10 text-xs font-bold text-white cursor-pointer"
            >
              Спробувати ще раз
            </button>
          </div>
        )}
      </div>

      {/* Manual entry */}
      <form
        onSubmit={submitManual}
        className="relative z-10 px-4 pt-4 pb-5 bg-zinc-950/95 border-t border-white/10 space-y-2.5 safe-bottom"
      >
        <div className="flex items-center gap-2 text-xs font-bold text-zinc-400">
          <Keyboard className="w-3.5 h-3.5" />
          <span>Ввести код або PIN вручну</span>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={manual}
            onChange={(e) => {
              const raw = (e.target as HTMLInputElement).value;
              setManual(raw.toLowerCase().startsWith("kfdx-sync://") ? raw : raw.toUpperCase());
              setInputError(null);
            }}
            placeholder={placeholder}
            className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-black/60 border border-white/15 text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
          />
          <button
            type="submit"
            className="px-4 h-11 rounded-xl bg-rose-600 text-xs font-bold text-white cursor-pointer shrink-0"
          >
            Далі
          </button>
        </div>
        {inputError && <div className="text-[11px] text-rose-400">{inputError}</div>}
      </form>
    </div>
  );
};
