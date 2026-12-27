import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Loader2,
  QrCode,
  RefreshCw,
  Server,
  Smartphone,
  Unlink,
  X,
} from "lucide-react";
import {
  buildJoinQrUri,
  isValidSyncCode,
  renderQrSvg,
  resolveDefaultSyncServerUrl,
  type PairingSession,
  type SyncConfig,
} from "@kfdx/sync-core";
import { playButtonClickSound } from "../services/sound";
import { getTvSyncEngine } from "../services/tvSync";

function formatRelative(tsSec: number): string {
  if (!tsSec) return "ще не синхронізовано";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - tsSec);
  if (diff < 15) return "щойно";
  if (diff < 60) return `${diff} с тому`;
  if (diff < 3600) return `${Math.floor(diff / 60)} хв тому`;
  return `${Math.floor(diff / 3600)} год тому`;
}

export const TvSyncSection: React.FC = () => {
  const engine = useMemo(() => getTvSyncEngine(), []);
  const defaultServerUrl = useMemo(() => resolveDefaultSyncServerUrl(), []);
  const [cfg, setCfg] = useState<SyncConfig>(() => engine.getConfig());
  const [syncing, setSyncing] = useState(() => engine.isSyncing());
  const [serverDraft, setServerDraft] = useState(cfg.serverUrl);
  const [showServerConfig, setShowServerConfig] = useState(() => !cfg.serverUrl);
  const [manualCode, setManualCode] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const isCustomServer = Boolean(
    cfg.serverUrl && defaultServerUrl && cfg.serverUrl !== defaultServerUrl
  );

  const [pairing, setPairing] = useState<PairingSession | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [showJoinQr, setShowJoinQr] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    setCfg(engine.getConfig());
    setSyncing(engine.isSyncing());
    return engine.subscribe((next) => {
      setCfg(next);
      setServerDraft(next.serverUrl);
      setSyncing(engine.isSyncing());
    });
  }, [engine]);

  useEffect(() => {
    if (!pairing) return;
    pollRef.current = setInterval(async () => {
      try {
        const res = await pairing.pollOnce();
        if (res.status === "ready" && res.code) {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setPairing(null);
          engine.enableWithCode(res.code, serverDraft.trim() || cfg.serverUrl);
          setStatusMsg("Телефон підключено! Синхронізація...");
          const syncRes = await engine.syncNow();
          setStatusMsg(
            syncRes.ok ? "Синхронізацію завершено!" : syncRes.error || "Помилка синхронізації"
          );
        } else if (res.status === "expired") {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setPairing(null);
          setStatusMsg("Час сесії вичерпано. Спробуйте ще раз.");
        }
      } catch {}
    }, 2500);

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [pairing, engine, serverDraft, cfg.serverUrl]);

  const pairQrSvg = useMemo(
    () => (pairing ? renderQrSvg(pairing.qrUri, 220) : ""),
    [pairing]
  );

  const joinQrSvg = useMemo(
    () =>
      showJoinQr && cfg.enabled && cfg.code
        ? renderQrSvg(buildJoinQrUri(cfg.code, cfg.serverUrl), 220)
        : "",
    [showJoinQr, cfg.enabled, cfg.code, cfg.serverUrl]
  );

  const saveServer = () => {
    const next = engine.setServerUrl(serverDraft);
    setServerDraft(next.serverUrl);
    return next.serverUrl;
  };

  const handleCheckServer = async () => {
    playButtonClickSound();
    const url = saveServer();
    setCheckingHealth(true);
    setStatusMsg(null);
    const res = await engine.checkHealth(url);
    setCheckingHealth(false);
    setStatusMsg(res.ok ? `Сервер доступний (${res.latencyMs} мс)` : res.error || "Недоступно");
  };

  const handleStartPairing = async () => {
    playButtonClickSound();
    const url = saveServer();
    setPairingBusy(true);
    setStatusMsg(null);
    try {
      const session = await engine.startPairingSession(url);
      setPairing(session);
      setShowJoinQr(false);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Не вдалося створити сесію");
    } finally {
      setPairingBusy(false);
    }
  };

  const handleCreateNew = async () => {
    playButtonClickSound();
    const url = saveServer();
    engine.enableWithNewCode(url);
    setShowJoinQr(true);
    setPairing(null);
    if (url) {
      const res = await engine.syncNow();
      setStatusMsg(res.ok ? "Код створено та синхронізовано" : res.error || "Помилка синку");
    } else {
      setStatusMsg("Код створено! Вкажіть URL сервера.");
    }
  };

  const handleJoinManual = async () => {
    playButtonClickSound();
    if (!isValidSyncCode(manualCode)) {
      setStatusMsg("Невірний формат коду (потрібно 16 символів)");
      return;
    }
    const url = saveServer();
    engine.enableWithCode(manualCode, url);
    setManualCode("");
    if (url) {
      const res = await engine.syncNow();
      setStatusMsg(res.ok ? "Підключено до синхронізації!" : res.error || "Помилка синку");
    } else {
      setStatusMsg("Код збережено. Вкажіть URL сервера.");
    }
  };

  const handleSyncNow = async () => {
    playButtonClickSound();
    saveServer();
    const res = await engine.syncNow();
    setStatusMsg(
      res.ok
        ? res.pulled || res.pushed
          ? "Дані синхронізовано"
          : "Усе вже актуально"
        : res.error || "Помилка синку"
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-black tracking-tight text-white flex items-center gap-3">
          <Cloud className="w-6 h-6 text-rose-500" />
          <span>Синхронізація KFDX</span>
        </h2>
        <p className="text-sm text-zinc-400 mt-1">
          E2E-шифрування закладок, «Продовжити перегляд» та прогресу серій між телефоном, ПК і ТБ.
        </p>
      </div>

      {statusMsg && (
        <div className="px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2 text-sm text-emerald-300">
          <Check className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Pairing QR view */}
      {pairing && (
        <div className="p-6 rounded-2xl bg-white/[0.05] border border-rose-500/40 flex flex-col md:flex-row items-center gap-6">
          <div
            className="rounded-2xl overflow-hidden bg-white p-2 shrink-0"
            dangerouslySetInnerHTML={{ __html: pairQrSvg }}
          />
          <div className="space-y-3 text-center md:text-left">
            <div className="text-lg font-black text-white">Відскануйте QR телефоном</div>
            <p className="text-sm text-zinc-300 max-w-md">
              У мобільному додатку відкрийте «Налаштування → Дані → Підключити ТБ / ПК» та наведіть камеру або введіть PIN:
            </p>
            <div className="inline-block px-5 py-3 rounded-2xl bg-black/60 border border-white/15 font-mono text-2xl font-black tracking-[0.3em] text-rose-400">
              {pairing.pairId.split("").join(" ")}
            </div>
            <div className="flex items-center justify-center md:justify-start gap-3 pt-1">
              <Loader2 className="w-4 h-4 animate-spin text-zinc-400" />
              <span className="text-xs text-zinc-400">Очікування підключення...</span>
              <button
                type="button"
                data-tv-focusable
                onClick={() => {
                  playButtonClickSound();
                  setPairing(null);
                }}
                className="ml-2 px-3 py-1.5 rounded-lg bg-white/10 text-xs font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
              >
                <X className="w-3.5 h-3.5 inline mr-1" />
                Скасувати
              </button>
            </div>
          </div>
        </div>
      )}

      {!cfg.enabled ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={pairingBusy}
              data-tv-focusable
              onClick={handleStartPairing}
              className="flex items-center gap-2.5 px-6 py-4 rounded-2xl bg-rose-600 hover:bg-rose-500 text-base font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-400 disabled:opacity-50"
            >
              {pairingBusy ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Smartphone className="w-5 h-5" />
              )}
              <span>Підключити з телефону (QR / PIN)</span>
            </button>
            <button
              type="button"
              data-tv-focusable
              onClick={handleCreateNew}
              className="flex items-center gap-2.5 px-6 py-4 rounded-2xl bg-white/10 hover:bg-white/20 border border-white/10 text-base font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
            >
              <QrCode className="w-5 h-5" />
              <span>Створити новий код</span>
            </button>
          </div>

          <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-zinc-400">
              Або ввести існуючий код вручну
            </div>
            <div className="flex flex-wrap gap-3">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode((e.target as HTMLInputElement).value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                data-tv-focusable
                className="flex-1 min-w-[240px] h-12 px-4 rounded-xl bg-black/50 border border-white/15 text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:ring-4 focus:ring-rose-500"
              />
              <button
                type="button"
                data-tv-focusable
                onClick={handleJoinManual}
                className="px-6 h-12 rounded-xl bg-white/15 hover:bg-white/25 text-sm font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
              >
                Підключити
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-base font-bold text-white flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                <span>Синхронізація активна</span>
              </div>
              <div className="text-sm text-zinc-300 mt-0.5">
                Остання синхронізація: {formatRelative(cfg.lastSyncedAt)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                disabled={syncing}
                data-tv-focusable
                onClick={handleSyncNow}
                className="flex items-center gap-2 px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-sm font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-400 disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>Синхронізувати</span>
              </button>
              <button
                type="button"
                data-tv-focusable
                onClick={() => {
                  playButtonClickSound();
                  setShowJoinQr((v) => !v);
                }}
                className="flex items-center gap-2 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 text-sm font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
              >
                <QrCode className="w-4 h-4" />
                <span>{showJoinQr ? "Сховати QR" : "QR для телефону"}</span>
              </button>
              <button
                type="button"
                data-tv-focusable
                onClick={() => {
                  playButtonClickSound();
                  if (!confirmDisable) {
                    setConfirmDisable(true);
                    setTimeout(() => setConfirmDisable(false), 4000);
                    return;
                  }
                  setConfirmDisable(false);
                  setShowJoinQr(false);
                  engine.disable();
                  setStatusMsg("Синхронізацію вимкнено (локальні дані збережено)");
                }}
                className={`flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-bold cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500 ${
                  confirmDisable
                    ? "bg-rose-600/30 border border-rose-500 text-rose-100"
                    : "bg-white/5 border border-white/10 text-zinc-300"
                }`}
              >
                <Unlink className="w-4 h-4" />
                <span>{confirmDisable ? "Підтвердити" : "Вимкнути"}</span>
              </button>
            </div>
          </div>

          {showJoinQr && (
            <div className="p-6 rounded-2xl bg-white/[0.04] border border-white/10 flex flex-col md:flex-row items-center gap-6">
              <div
                className="rounded-2xl overflow-hidden bg-white p-2 shrink-0"
                dangerouslySetInnerHTML={{ __html: joinQrSvg }}
              />
              <div className="space-y-2 text-center md:text-left">
                <div className="text-lg font-black text-white">Код синхронізації</div>
                <div className="inline-block px-4 py-2 rounded-xl bg-black/60 border border-white/15 font-mono text-lg font-bold tracking-wider text-white">
                  {cfg.code}
                </div>
                <p className="text-sm text-zinc-400 max-w-md">
                  Відскануйте цей QR у мобільному додатку або збережіть код для відновлення на іншому пристрої.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional custom server disclosure */}
      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
        <button
          type="button"
          data-tv-focusable
          onClick={() => {
            playButtonClickSound();
            setShowServerConfig((v) => !v);
          }}
          className="w-full flex items-center justify-between gap-2 text-sm font-medium text-zinc-400 hover:text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500 rounded-xl px-2 py-1"
        >
          <span className="flex items-center gap-2">
            <Server className="w-4 h-4" />
            <span>Власний сервер (опціонально)</span>
            {isCustomServer && (
              <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-xs font-bold">
                Власний
              </span>
            )}
          </span>
          {showServerConfig ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </button>
        {showServerConfig && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap gap-3">
              <input
                type="text"
                value={serverDraft}
                onChange={(e) => setServerDraft((e.target as HTMLInputElement).value)}
                onBlur={saveServer}
                placeholder="https://kfdx-sync.your-subdomain.workers.dev"
                data-tv-focusable
                className="flex-1 min-w-[260px] h-12 px-4 rounded-xl bg-black/50 border border-white/15 text-sm text-white placeholder-zinc-500 focus:outline-none focus:ring-4 focus:ring-rose-500"
              />
              <button
                type="button"
                disabled={checkingHealth}
                data-tv-focusable
                onClick={handleCheckServer}
                className="px-5 h-12 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-sm font-bold text-white cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500 disabled:opacity-50"
              >
                {checkingHealth ? "Перевірка..." : "Перевірити"}
              </button>
              {defaultServerUrl && serverDraft !== defaultServerUrl && (
                <button
                  type="button"
                  data-tv-focusable
                  onClick={() => {
                    playButtonClickSound();
                    setServerDraft(defaultServerUrl);
                    engine.setServerUrl(defaultServerUrl);
                    setStatusMsg("Повернено стандартний сервер");
                  }}
                  className="px-5 h-12 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-sm font-bold text-zinc-200 cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
                >
                  Стандартний
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
