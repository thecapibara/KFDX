import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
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
  type SyncEngine,
} from "@kfdx/sync-core";

interface SyncSettingsPanelProps {
  engine: SyncEngine;
}

function formatRelative(tsSec: number): string {
  if (!tsSec) return "ще не синхронізовано";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - tsSec);
  if (diff < 15) return "щойно";
  if (diff < 60) return `${diff} с тому`;
  if (diff < 3600) return `${Math.floor(diff / 60)} хв тому`;
  return `${Math.floor(diff / 3600)} год тому`;
}

export const SyncSettingsPanel: React.FC<SyncSettingsPanelProps> = ({ engine }) => {
  const defaultServerUrl = useMemo(() => resolveDefaultSyncServerUrl(), []);
  const [cfg, setCfg] = useState<SyncConfig>(() => engine.getConfig());
  const [syncing, setSyncing] = useState(() => engine.isSyncing());
  const [serverDraft, setServerDraft] = useState(cfg.serverUrl);
  const [showServerConfig, setShowServerConfig] = useState(() => !cfg.serverUrl);
  const [manualCode, setManualCode] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [statusOk, setStatusOk] = useState(true);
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
          setStatusOk(true);
          setStatusMsg("Телефон підключено! Синхронізація...");
          const syncRes = await engine.syncNow();
          setStatusOk(syncRes.ok);
          setStatusMsg(
            syncRes.ok ? "Дані синхронізовано!" : syncRes.error || "Помилка синхронізації"
          );
        } else if (res.status === "expired") {
          if (pollRef.current) clearInterval(pollRef.current);
          pollRef.current = null;
          setPairing(null);
          setStatusOk(false);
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
    () => (pairing ? renderQrSvg(pairing.qrUri, 200) : ""),
    [pairing]
  );

  const joinQrSvg = useMemo(
    () =>
      showJoinQr && cfg.enabled && cfg.code
        ? renderQrSvg(buildJoinQrUri(cfg.code, cfg.serverUrl), 200)
        : "",
    [showJoinQr, cfg.enabled, cfg.code, cfg.serverUrl]
  );

  const flash = (msg: string, ok = true) => {
    setStatusOk(ok);
    setStatusMsg(msg);
  };

  const saveServer = () => {
    const next = engine.setServerUrl(serverDraft);
    setServerDraft(next.serverUrl);
    return next.serverUrl;
  };

  const handleCheckServer = async () => {
    const url = saveServer();
    setCheckingHealth(true);
    setStatusMsg(null);
    const res = await engine.checkHealth(url);
    setCheckingHealth(false);
    flash(res.ok ? `Сервер доступний (${res.latencyMs} мс)` : res.error || "Недоступно", res.ok);
  };

  const handleStartPairing = async () => {
    const url = saveServer();
    setPairingBusy(true);
    setStatusMsg(null);
    try {
      const session = await engine.startPairingSession(url);
      setPairing(session);
      setShowJoinQr(false);
    } catch (err) {
      flash(err instanceof Error ? err.message : "Не вдалося створити сесію", false);
    } finally {
      setPairingBusy(false);
    }
  };

  const handleCreateNew = async () => {
    const url = saveServer();
    engine.enableWithNewCode(url);
    setShowJoinQr(true);
    setPairing(null);
    if (url) {
      const res = await engine.syncNow();
      flash(res.ok ? "Код створено та синхронізовано" : res.error || "Помилка синку", res.ok);
    } else {
      flash("Код створено! Вкажіть URL сервера синхронізації.");
    }
  };

  const handleJoinManual = async () => {
    if (!isValidSyncCode(manualCode)) {
      flash("Невірний формат коду (потрібно 16 символів)", false);
      return;
    }
    const url = saveServer();
    engine.enableWithCode(manualCode, url);
    setManualCode("");
    if (url) {
      const res = await engine.syncNow();
      flash(res.ok ? "Підключено до синхронізації!" : res.error || "Помилка синку", res.ok);
    } else {
      flash("Код збережено. Вкажіть URL сервера.");
    }
  };

  const handleSyncNow = async () => {
    saveServer();
    const res = await engine.syncNow();
    flash(
      res.ok
        ? res.pulled || res.pushed
          ? "Дані синхронізовано"
          : "Усе вже актуально"
        : res.error || "Помилка синку",
      res.ok
    );
  };

  const copyCode = () => {
    if (!cfg.code) return;
    navigator.clipboard?.writeText(cfg.code).then(
      () => flash("Код скопійовано"),
      () => flash("Не вдалося скопіювати", false)
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-base font-black text-white flex items-center gap-2">
          <Cloud className="w-5 h-5 text-rose-500" />
          <span>Синхронізація KFDX</span>
        </h3>
        <p className="text-xs text-zinc-400 mt-1">
          Наскрізне шифрування (ChaCha20 + HMAC-SHA256). Сервер не бачить ваших закладок чи історії.
        </p>
      </div>

      {statusMsg && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs flex items-center gap-1.5 ${
            statusOk
              ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
              : "bg-rose-500/10 border-rose-500/25 text-rose-400"
          }`}
        >
          {statusOk ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Pairing QR view */}
      {pairing && (
        <div className="p-5 rounded-2xl bg-white/[0.04] border border-rose-500/40 flex flex-col sm:flex-row items-center gap-5">
          <div
            className="rounded-2xl overflow-hidden bg-white p-2 shrink-0"
            dangerouslySetInnerHTML={{ __html: pairQrSvg }}
          />
          <div className="space-y-2.5 text-center sm:text-left">
            <div className="text-sm font-black text-white">Відскануйте QR телефоном</div>
            <p className="text-xs text-zinc-400">
              Відкрийте мобільний додаток → «Налаштування → Дані → Підключити ТБ / ПК» або введіть PIN:
            </p>
            <div className="inline-block px-4 py-2 rounded-xl bg-black/60 border border-white/15 font-mono text-xl font-black tracking-[0.25em] text-rose-400">
              {pairing.pairId.split("").join(" ")}
            </div>
            <div className="flex items-center justify-center sm:justify-start gap-2 pt-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-zinc-400" />
              <span className="text-[11px] text-zinc-400">Очікування підключення...</span>
              <button
                type="button"
                onClick={() => setPairing(null)}
                className="ml-2 px-2.5 py-1 rounded-lg bg-white/10 text-[11px] font-bold text-white cursor-pointer"
              >
                Скасувати
              </button>
            </div>
          </div>
        </div>
      )}

      {!cfg.enabled ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={pairingBusy}
              onClick={handleStartPairing}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
            >
              {pairingBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Smartphone className="w-4 h-4" />
              )}
              <span>Підключити з телефону (QR / PIN)</span>
            </button>
            <button
              type="button"
              onClick={handleCreateNew}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-bold text-white cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              <span>Створити новий код</span>
            </button>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
              Або ввести існуючий код
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX"
                className="flex-1 h-10 px-3 rounded-xl bg-black/50 border border-white/10 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
              <button
                type="button"
                onClick={handleJoinManual}
                className="px-4 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Підключити
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-bold text-white flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                <span>Синхронізація активна</span>
              </div>
              <div className="text-xs text-zinc-300 mt-0.5">
                Останнє оновлення: {formatRelative(cfg.lastSyncedAt)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncNow}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
              >
                {syncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Синхронізувати</span>
              </button>
              <button
                type="button"
                onClick={() => setShowJoinQr((v) => !v)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{showJoinQr ? "Сховати QR" : "QR / код"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!confirmDisable) {
                    setConfirmDisable(true);
                    setTimeout(() => setConfirmDisable(false), 3500);
                    return;
                  }
                  setConfirmDisable(false);
                  setShowJoinQr(false);
                  engine.disable();
                  flash("Синхронізацію вимкнено (локальні дані збережено)");
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                  confirmDisable
                    ? "bg-rose-600/30 border border-rose-500 text-rose-100"
                    : "bg-white/5 border border-white/10 text-zinc-300"
                }`}
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>{confirmDisable ? "Точно?" : "Вимкнути"}</span>
              </button>
            </div>
          </div>

          {showJoinQr && (
            <div className="p-5 rounded-2xl bg-white/[0.04] border border-white/10 flex flex-col sm:flex-row items-center gap-5">
              <div
                className="rounded-2xl overflow-hidden bg-white p-2 shrink-0"
                dangerouslySetInnerHTML={{ __html: joinQrSvg }}
              />
              <div className="space-y-2 text-center sm:text-left">
                <div className="text-sm font-black text-white">Код синхронізації</div>
                <div className="inline-block px-3.5 py-2 rounded-xl bg-black/60 border border-white/15 font-mono text-sm font-bold tracking-wider text-white">
                  {cfg.code}
                </div>
                <div>
                  <button
                    type="button"
                    onClick={copyCode}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Скопіювати код</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Optional custom server disclosure */}
      <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
        <button
          type="button"
          onClick={() => setShowServerConfig((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-xs font-medium text-zinc-400 hover:text-white cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5" />
            <span>Власний сервер (опціонально)</span>
            {isCustomServer && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                Власний
              </span>
            )}
          </span>
          {showServerConfig ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
        {showServerConfig && (
          <div className="flex flex-wrap gap-2 pt-1">
            <input
              type="text"
              value={serverDraft}
              onChange={(e) => setServerDraft(e.target.value)}
              onBlur={saveServer}
              placeholder="https://kfdx-sync.your-subdomain.workers.dev"
              className="flex-1 min-w-[200px] h-10 px-3 rounded-xl bg-black/50 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
            />
            <button
              type="button"
              disabled={checkingHealth}
              onClick={handleCheckServer}
              className="px-4 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
            >
              {checkingHealth ? "..." : "Перевірити"}
            </button>
            {defaultServerUrl && serverDraft !== defaultServerUrl && (
              <button
                type="button"
                onClick={() => {
                  setServerDraft(defaultServerUrl);
                  engine.setServerUrl(defaultServerUrl);
                  flash("Повернено стандартний сервер");
                }}
                className="px-3 h-10 rounded-xl bg-white/10 hover:bg-white/20 border border-white/10 text-xs font-bold text-zinc-200 cursor-pointer"
              >
                Стандартний
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
