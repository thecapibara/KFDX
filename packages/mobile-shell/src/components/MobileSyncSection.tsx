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
  ScanLine,
  Server,
  Share2,
  Unlink,
  X,
} from "lucide-react";
import {
  SyncEngine,
  buildJoinQrUri,
  renderQrSvg,
  resolveDefaultSyncServerUrl,
  type ParsedSyncQr,
  type SyncConfig,
} from "@kfdx/sync-core";
import { mobilePlatform } from "../platform/bridge";
import { MobileQrScanner } from "./MobileQrScanner";

interface MobileSyncSectionProps {
  syncController: SyncEngine;
  onFlash: (msg: string) => void;
}

function formatRelative(tsSec: number): string {
  if (!tsSec) return "ще не синхронізовано";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - tsSec);
  if (diff < 15) return "щойно";
  if (diff < 60) return `${diff} с тому`;
  if (diff < 3600) return `${Math.floor(diff / 60)} хв тому`;
  return `${Math.floor(diff / 3600)} год тому`;
}

export const MobileSyncSection: React.FC<MobileSyncSectionProps> = ({
  syncController,
  onFlash,
}) => {
  const [cfg, setCfg] = useState<SyncConfig>(() => syncController.getConfig());
  const [syncing, setSyncing] = useState(() => syncController.isSyncing());
  const defaultServerUrl = useMemo(() => resolveDefaultSyncServerUrl(), []);
  const [serverDraft, setServerDraft] = useState(cfg.serverUrl);
  const [showServerConfig, setShowServerConfig] = useState(() => !cfg.serverUrl);
  const [health, setHealth] = useState<{ ok: boolean; latencyMs: number; error?: string } | null>(
    null
  );
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [scannerMode, setScannerMode] = useState<null | "join" | "pair">(null);
  const [showMyQr, setShowMyQr] = useState(false);
  const [confirmDisable, setConfirmDisable] = useState(false);
  const [busy, setBusy] = useState(false);
  const serverFocusedRef = useRef(false);

  const isCustomServer = Boolean(
    cfg.serverUrl && defaultServerUrl && cfg.serverUrl !== defaultServerUrl
  );

  useEffect(() => {
    setCfg(syncController.getConfig());
    setSyncing(syncController.isSyncing());
    return syncController.subscribe((next) => {
      setCfg(next);
      if (!serverFocusedRef.current) {
        setServerDraft(next.serverUrl);
      }
      setSyncing(syncController.isSyncing());
    });
  }, [syncController]);

  useEffect(() => {
    if (!showMyQr) return;
    return mobilePlatform.onBack(() => setShowMyQr(false));
  }, [showMyQr]);

  const myQrSvg = useMemo(() => {
    if (!showMyQr || !cfg.enabled || !cfg.code) return "";
    return renderQrSvg(buildJoinQrUri(cfg.code, cfg.serverUrl), 210);
  }, [showMyQr, cfg.enabled, cfg.code, cfg.serverUrl]);

  const saveServer = () => {
    const updated = syncController.setServerUrl(serverDraft);
    setServerDraft(updated.serverUrl);
    return updated.serverUrl;
  };

  const handleCheckServer = async () => {
    const url = saveServer();
    setCheckingHealth(true);
    setHealth(null);
    const res = await syncController.checkHealth(url);
    setHealth(res);
    setCheckingHealth(false);
    onFlash(res.ok ? `Сервер доступний (${res.latencyMs} мс)` : res.error || "Сервер недоступний");
  };

  const handleEnableNew = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const url = saveServer();
      syncController.enableWithNewCode(url);
      if (!url) {
        onFlash("Код створено! Вкажіть URL сервера для хмарного синку.");
        return;
      }
      const res = await syncController.syncNow();
      onFlash(res.ok ? "Синхронізацію увімкнено" : res.error || "Помилка синхронізації");
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    saveServer();
    const res = await syncController.syncNow();
    if (!res.ok) {
      onFlash(res.error || "Помилка синхронізації");
    } else if (res.pulled || res.pushed) {
      onFlash("Дані синхронізовано");
    } else {
      onFlash("Усе вже актуально");
    }
  };

  const handleScanResult = async (parsed: ParsedSyncQr) => {
    const mode = scannerMode;
    setScannerMode(null);

    try {
      if (mode === "pair" || parsed.kind === "pair" || parsed.kind === "pin") {
        if (!cfg.enabled || !cfg.code) {
          onFlash("Спочатку увімкніть синхронізацію на телефоні");
          return;
        }
        if (parsed.kind === "join") {
          onFlash("Це код кімнати, а не QR/PIN пристрою для підключення");
          return;
        }
        const targetServer =
          (parsed.kind === "pair" && parsed.serverUrl) || saveServer() || cfg.serverUrl;
        await syncController.fulfillPairing(
          parsed.pairId,
          parsed.kind === "pair" ? parsed.pairSecret : null,
          cfg.code,
          targetServer
        );
        onFlash("Пристрій підключено!");
        syncController.syncNow().catch(() => {});
        return;
      }

      if (parsed.kind === "join") {
        const targetServer = parsed.serverUrl || saveServer() || cfg.serverUrl;
        syncController.enableWithCode(parsed.code, targetServer);
        setServerDraft(targetServer);
        if (!targetServer) {
          onFlash("Код застосовано! Вкажіть URL сервера.");
          return;
        }
        const res = await syncController.syncNow();
        onFlash(res.ok ? "Приєднано до синхронізації" : res.error || "Помилка синхронізації");
      }
    } catch (err) {
      onFlash(err instanceof Error ? err.message : "Помилка підключення");
    }
  };

  const copyCode = () => {
    if (!cfg.code) return;
    navigator.clipboard?.writeText(cfg.code).then(
      () => onFlash("Код скопійовано"),
      () => onFlash("Не вдалося скопіювати")
    );
  };

  const shareCode = () => {
    if (!cfg.code) return;
    const text = `Код синхронізації KFDX: ${cfg.code}`;
    if (navigator.share) {
      navigator.share({ title: "KFDX Sync", text }).catch(() => {});
    } else {
      copyCode();
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              cfg.enabled
                ? "bg-emerald-500/15 text-emerald-400"
                : "bg-white/10 text-zinc-300"
            }`}
          >
            <Cloud className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold text-white flex items-center gap-1.5">
              <span>Синхронізація</span>
              {cfg.enabled && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block" />
              )}
            </div>
            <div className="text-[11px] text-zinc-400 truncate">
              {cfg.enabled
                ? `E2E · ${formatRelative(cfg.lastSyncedAt)}`
                : "Закладки та прогрес між ПК, ТБ і телефоном"}
            </div>
          </div>
        </div>
        {cfg.enabled && (
          <button
            type="button"
            disabled={syncing}
            onClick={handleSyncNow}
            className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-white cursor-pointer disabled:opacity-50 shrink-0"
            aria-label="Синхронізувати"
          >
            {syncing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {!cfg.enabled ? (
        <div className="grid grid-cols-1 gap-2 pt-1">
          <button
            type="button"
            onClick={handleEnableNew}
            className="w-full py-2.5 rounded-xl bg-rose-600 text-xs font-bold text-white cursor-pointer"
          >
            Увімкнути синхронізацію
          </button>
          <button
            type="button"
            onClick={() => setScannerMode("join")}
            className="w-full py-2.5 rounded-xl bg-white/10 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
          >
            <ScanLine className="w-4 h-4" />
            <span>Сканувати QR або ввести код</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={() => setScannerMode("pair")}
            className="w-full py-2.5 rounded-xl bg-rose-600 text-xs font-bold text-white flex items-center justify-center gap-2 cursor-pointer"
          >
            <ScanLine className="w-4 h-4" />
            <span>Підключити ТБ / ПК (QR або PIN)</span>
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowMyQr(true)}
              className="py-2.5 rounded-xl bg-white/10 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Мій QR / код</span>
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
                syncController.disable();
                onFlash("Синхронізацію вимкнено (локальні дані збережено)");
              }}
              className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                confirmDisable
                  ? "bg-rose-600/30 border border-rose-500 text-rose-200"
                  : "bg-white/5 border border-white/10 text-zinc-300"
              }`}
            >
              <Unlink className="w-3.5 h-3.5" />
              <span>{confirmDisable ? "Точно вимкнути?" : "Вимкнути"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Optional custom server disclosure */}
      <div className="pt-1 border-t border-white/5">
        <button
          type="button"
          onClick={() => setShowServerConfig((v) => !v)}
          className="w-full flex items-center justify-between gap-2 py-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-200 cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <Server className="w-3.5 h-3.5" />
            <span>Власний сервер (опціонально)</span>
            {isCustomServer && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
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
          <div className="space-y-2 pt-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={serverDraft}
                onFocus={() => {
                  serverFocusedRef.current = true;
                }}
                onChange={(e) => {
                  setServerDraft((e.target as HTMLInputElement).value);
                  setHealth(null);
                }}
                onBlur={() => {
                  serverFocusedRef.current = false;
                  saveServer();
                }}
                placeholder="URL сервера (https://kfdx-sync...workers.dev)"
                className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-black/40 border border-white/10 text-[11px] text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
              <button
                type="button"
                disabled={checkingHealth}
                onClick={handleCheckServer}
                className="px-3 h-9 rounded-xl bg-white/10 text-[11px] font-bold text-white cursor-pointer shrink-0 disabled:opacity-50"
              >
                {checkingHealth ? "..." : "Перевірити"}
              </button>
            </div>
            {defaultServerUrl && serverDraft !== defaultServerUrl && (
              <button
                type="button"
                onClick={() => {
                  setServerDraft(defaultServerUrl);
                  syncController.setServerUrl(defaultServerUrl);
                  setHealth(null);
                  onFlash("Повернено стандартний сервер");
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 text-[10px] font-bold text-zinc-200 cursor-pointer"
              >
                Стандартний
              </button>
            )}
            {health && (
              <div
                className={`text-[11px] flex items-center gap-1.5 ${
                  health.ok ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {health.ok ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                <span>
                  {health.ok ? `Онлайн (${health.latencyMs} мс)` : health.error || "Недоступно"}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {scannerMode && (
        <MobileQrScanner
          title={scannerMode === "pair" ? "Підключити ТБ / ПК" : "Приєднатися до синку"}
          subtitle={
            scannerMode === "pair"
              ? "Відскануйте QR або введіть 6-символьний PIN з екрану ТБ/ПК"
              : "Відскануйте QR або введіть 16-символьний код синхронізації"
          }
          onResult={handleScanResult}
          onClose={() => setScannerMode(null)}
        />
      )}

      {showMyQr && cfg.enabled && (
        <div
          onClick={() => setShowMyQr(false)}
          className="fixed inset-0 z-[85] bg-black/80 flex items-center justify-center p-5 touch-none overscroll-none"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-zinc-900 border border-white/15 p-5 space-y-4 text-center"
          >
            <div className="flex items-center justify-between">
              <div className="text-base font-black text-white">Код синхронізації</div>
              <button
                type="button"
                onClick={() => setShowMyQr(false)}
                className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              className="mx-auto w-fit rounded-2xl overflow-hidden bg-white p-2"
              dangerouslySetInnerHTML={{ __html: myQrSvg }}
            />
            <div className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 font-mono text-sm font-bold text-white tracking-wider">
              {cfg.code}
            </div>
            <p className="text-[11px] text-zinc-400">
              Збережіть цей код, щоб відновити закладки та прогрес на новому пристрої.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={copyCode}
                className="py-2.5 rounded-xl bg-white/10 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Копіювати</span>
              </button>
              <button
                type="button"
                onClick={shareCode}
                className="py-2.5 rounded-xl bg-rose-600 text-xs font-bold text-white flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Поділитись</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
