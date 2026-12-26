import {
  type SyncNamespace,
  decryptPairingCode,
  decryptSyncBlob,
  deriveRoomId,
  encryptPairingCode,
  encryptSyncBlob,
  generatePairSecret,
  generateSyncCode,
  isValidSyncCode,
  normalizeSyncCode,
} from "./crypto";
import { type SyncSnapshot, mergeSnapshots, snapshotsEqual } from "./merge";
import { buildPairQrUri } from "./qr";

const ENV_SYNC_URL = (() => {
  try {
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    return (meta.env?.VITE_KFDX_SYNC_URL || "").trim().replace(/\/+$/, "");
  } catch {
    return "";
  }
})();

export const DEFAULT_SYNC_SERVER_URL = ENV_SYNC_URL;

export function resolveDefaultSyncServerUrl(): string {
  if (DEFAULT_SYNC_SERVER_URL) return DEFAULT_SYNC_SERVER_URL;
  try {
    if (
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
    ) {
      return "/__kfdx_sync";
    }
  } catch {}
  return "";
}

export interface SyncHttpRequest {
  url: string;
  method: "GET" | "PUT" | "POST";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface SyncHttpResponse {
  ok: boolean;
  status: number;
  text: string;
}

export type SyncHttpAdapter = (req: SyncHttpRequest) => Promise<SyncHttpResponse>;

export const browserFetchAdapter: SyncHttpAdapter = async (req) => {
  const timeoutMs = req.timeoutMs || 12000;
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  if (typeof AbortController !== "undefined") {
    controller = new AbortController();
    timer = setTimeout(() => controller?.abort(), timeoutMs);
  }
  try {
    const res = await fetch(req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      signal: controller ? controller.signal : undefined,
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export interface SyncConfig {
  enabled: boolean;
  code: string;
  serverUrl: string;
  lastSyncedAt: number;
  lastRev: number;
}

function configKey(storagePrefix: string): string {
  return `${storagePrefix}_sync_config`;
}

export function loadSyncConfig(storagePrefix: string): SyncConfig {
  const def: SyncConfig = {
    enabled: false,
    code: "",
    serverUrl: resolveDefaultSyncServerUrl(),
    lastSyncedAt: 0,
    lastRev: 0,
  };
  try {
    if (typeof localStorage === "undefined") return def;
    const raw = localStorage.getItem(configKey(storagePrefix));
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<SyncConfig>;
    return {
      enabled: Boolean(parsed.enabled && parsed.code && isValidSyncCode(parsed.code)),
      code: parsed.code ? normalizeSyncCode(parsed.code) : "",
      serverUrl:
        typeof parsed.serverUrl === "string" && parsed.serverUrl.trim()
          ? parsed.serverUrl.trim().replace(/\/+$/, "")
          : def.serverUrl,
      lastSyncedAt: Number(parsed.lastSyncedAt) || 0,
      lastRev: Number(parsed.lastRev) || 0,
    };
  } catch {
    return def;
  }
}

export function saveSyncConfig(storagePrefix: string, cfg: SyncConfig): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(configKey(storagePrefix), JSON.stringify(cfg));
  } catch {}
}

export function clearSyncConfig(storagePrefix: string): void {
  const prev = loadSyncConfig(storagePrefix);
  saveSyncConfig(storagePrefix, {
    enabled: false,
    code: "",
    serverUrl: prev.serverUrl,
    lastSyncedAt: 0,
    lastRev: 0,
  });
}

export interface SyncResult {
  ok: boolean;
  pulled: boolean;
  pushed: boolean;
  rev?: number;
  error?: string;
}

export interface PairingSession {
  pairId: string;
  pairSecret: string;
  qrUri: string;
  expiresIn: number;
  pollOnce: () => Promise<{ status: "pending" | "ready" | "expired"; code?: string }>;
}

export interface SyncEngineAdapter {
  storagePrefix: string;
  namespace: SyncNamespace;
  http?: SyncHttpAdapter;
  readLocal: () => Promise<SyncSnapshot>;
  writeLocal: (merged: SyncSnapshot) => Promise<void>;
}

function normalizeServerUrl(url: string): string {
  return (url || "").trim().replace(/\/+$/, "");
}

export class SyncEngine {
  private readonly adapter: SyncEngineAdapter;
  private readonly listeners = new Set<(cfg: SyncConfig) => void>();
  private inFlight: Promise<SyncResult> | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private syncing = false;

  constructor(adapter: SyncEngineAdapter) {
    this.adapter = adapter;
  }

  getConfig(): SyncConfig {
    return loadSyncConfig(this.adapter.storagePrefix);
  }

  getNamespace(): SyncNamespace {
    return this.adapter.namespace;
  }

  isSyncing(): boolean {
    return this.syncing;
  }

  subscribe(fn: (cfg: SyncConfig) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emit(cfg: SyncConfig): void {
    this.listeners.forEach((fn) => {
      try {
        fn(cfg);
      } catch {}
    });
  }

  private request(req: SyncHttpRequest): Promise<SyncHttpResponse> {
    const http = this.adapter.http || browserFetchAdapter;
    return http(req);
  }

  setServerUrl(url: string): SyncConfig {
    const next: SyncConfig = {
      ...this.getConfig(),
      serverUrl: normalizeServerUrl(url),
    };
    saveSyncConfig(this.adapter.storagePrefix, next);
    this.emit(next);
    return next;
  }

  enableWithNewCode(serverUrl?: string): SyncConfig {
    const current = this.getConfig();
    const next: SyncConfig = {
      enabled: true,
      code: generateSyncCode(),
      serverUrl:
        serverUrl !== undefined ? normalizeServerUrl(serverUrl) : current.serverUrl,
      lastSyncedAt: 0,
      lastRev: 0,
    };
    saveSyncConfig(this.adapter.storagePrefix, next);
    this.emit(next);
    return next;
  }

  enableWithCode(code: string, serverUrl?: string): SyncConfig {
    if (!isValidSyncCode(code)) {
      throw new Error("Невірний формат коду синхронізації");
    }
    const current = this.getConfig();
    const next: SyncConfig = {
      enabled: true,
      code: normalizeSyncCode(code),
      serverUrl:
        serverUrl !== undefined ? normalizeServerUrl(serverUrl) : current.serverUrl,
      lastSyncedAt: 0,
      lastRev: 0,
    };
    saveSyncConfig(this.adapter.storagePrefix, next);
    this.emit(next);
    return next;
  }

  disable(): SyncConfig {
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    clearSyncConfig(this.adapter.storagePrefix);
    const next = this.getConfig();
    this.emit(next);
    return next;
  }

  async checkHealth(
    serverUrl?: string
  ): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
    const base = normalizeServerUrl(serverUrl !== undefined ? serverUrl : this.getConfig().serverUrl);
    if (!base) {
      return { ok: false, latencyMs: 0, error: "Вкажіть URL сервера синхронізації" };
    }
    const started = Date.now();
    try {
      const res = await this.request({
        url: `${base}/health`,
        method: "GET",
        timeoutMs: 8000,
      });
      const latencyMs = Date.now() - started;
      if (!res.ok) {
        return { ok: false, latencyMs, error: `HTTP ${res.status}` };
      }
      const parsed = JSON.parse(res.text) as { ok?: boolean };
      return parsed && parsed.ok
        ? { ok: true, latencyMs }
        : { ok: false, latencyMs, error: "Некоректна відповідь сервера" };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : "Сервер недоступний",
      };
    }
  }

  schedulePush(delayMs = 4000): void {
    const cfg = this.getConfig();
    if (!cfg.enabled || !cfg.code || !cfg.serverUrl) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      this.syncNow().catch(() => {});
    }, delayMs);
  }

  syncNow(): Promise<SyncResult> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.runSync().finally(() => {
      this.inFlight = null;
      this.syncing = false;
      this.emit(this.getConfig());
    });
    return this.inFlight;
  }

  private async runSync(): Promise<SyncResult> {
    const cfg = this.getConfig();
    if (!cfg.enabled || !cfg.code) {
      return { ok: false, pulled: false, pushed: false, error: "Синхронізація вимкнена" };
    }
    const base = normalizeServerUrl(cfg.serverUrl);
    if (!base) {
      return {
        ok: false,
        pulled: false,
        pushed: false,
        error: "Вкажіть URL сервера синхронізації",
      };
    }

    this.syncing = true;
    this.emit(cfg);

    try {
      const roomId = deriveRoomId(cfg.code, this.adapter.namespace);
      const local = await this.adapter.readLocal();

      const getRes = await this.request({
        url: `${base}/sync/${roomId}`,
        method: "GET",
        timeoutMs: 12000,
      });

      let remote: SyncSnapshot | null = null;
      let rev = cfg.lastRev;

      if (getRes.status === 200) {
        const record = JSON.parse(getRes.text) as { blob?: string; rev?: number };
        if (record && typeof record.blob === "string") {
          const decrypted = decryptSyncBlob(record.blob, cfg.code, this.adapter.namespace);
          remote = JSON.parse(decrypted) as SyncSnapshot;
          if (typeof record.rev === "number") rev = record.rev;
        }
      } else if (getRes.status !== 404) {
        return {
          ok: false,
          pulled: false,
          pushed: false,
          error: `Помилка сервера (HTTP ${getRes.status})`,
        };
      }

      const merged = remote ? mergeSnapshots(local, remote) : local;
      let pulled = false;
      let pushed = false;

      if (remote && !snapshotsEqual(local, merged)) {
        await this.adapter.writeLocal(merged);
        pulled = true;
      }

      if (!remote || !snapshotsEqual(remote, merged)) {
        const blob = encryptSyncBlob(JSON.stringify(merged), cfg.code, this.adapter.namespace);
        const putRes = await this.request({
          url: `${base}/sync/${roomId}`,
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ blob }),
          timeoutMs: 15000,
        });
        if (!putRes.ok) {
          return {
            ok: false,
            pulled,
            pushed: false,
            error: `Не вдалося зберегти на сервері (HTTP ${putRes.status})`,
          };
        }
        try {
          const out = JSON.parse(putRes.text) as { rev?: number };
          if (typeof out.rev === "number") rev = out.rev;
        } catch {}
        pushed = true;
      }

      const next: SyncConfig = {
        ...this.getConfig(),
        lastSyncedAt: Math.floor(Date.now() / 1000),
        lastRev: rev,
      };
      saveSyncConfig(this.adapter.storagePrefix, next);
      this.emit(next);
      return { ok: true, pulled, pushed, rev };
    } catch (err) {
      return {
        ok: false,
        pulled: false,
        pushed: false,
        error: err instanceof Error ? err.message : "Помилка синхронізації",
      };
    }
  }

  async startPairingSession(serverUrl?: string): Promise<PairingSession> {
    const base = normalizeServerUrl(serverUrl !== undefined ? serverUrl : this.getConfig().serverUrl);
    if (!base) throw new Error("Вкажіть URL сервера синхронізації");

    const res = await this.request({
      url: `${base}/pair`,
      method: "POST",
      timeoutMs: 10000,
    });
    if (!res.ok) {
      throw new Error(`Не вдалося створити сесію (HTTP ${res.status})`);
    }
    const data = JSON.parse(res.text) as { pairId: string; expiresIn?: number };
    const pairId = (data.pairId || "").toUpperCase();
    const pairSecret = generatePairSecret();
    const qrUri = buildPairQrUri(pairId, pairSecret, base);

    return {
      pairId,
      pairSecret,
      qrUri,
      expiresIn: data.expiresIn || 300,
      pollOnce: async () => {
        const pollRes = await this.request({
          url: `${base}/pair/${pairId}`,
          method: "GET",
          timeoutMs: 8000,
        });
        if (pollRes.status === 202) return { status: "pending" };
        if (pollRes.status === 404) return { status: "expired" };
        if (pollRes.status === 200) {
          const rec = JSON.parse(pollRes.text) as { status?: string; payload?: string };
          if (rec && rec.status === "ready" && typeof rec.payload === "string") {
            // Try decrypting with QR ephemeral secret first, fall back to manual 6-char PIN
            let code: string;
            try {
              code = decryptPairingCode(rec.payload, pairSecret);
            } catch {
              code = decryptPairingCode(rec.payload, pairId);
            }
            return { status: "ready", code: normalizeSyncCode(code) };
          }
        }
        return { status: "pending" };
      },
    };
  }

  async fulfillPairing(
    pairId: string,
    pairSecret: string | null,
    code: string,
    serverUrl?: string
  ): Promise<void> {
    const base = normalizeServerUrl(serverUrl !== undefined ? serverUrl : this.getConfig().serverUrl);
    if (!base) throw new Error("Вкажіть URL сервера синхронізації");
    const cleanPairId = pairId.trim().toUpperCase();
    const secret = pairSecret && pairSecret.trim() ? pairSecret.trim() : cleanPairId;
    const payload = encryptPairingCode(code, secret);

    const res = await this.request({
      url: `${base}/pair/${cleanPairId}`,
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload }),
      timeoutMs: 10000,
    });
    if (!res.ok) {
      if (res.status === 404) throw new Error("Код підключення не знайдено або він прострочений");
      if (res.status === 409) throw new Error("Цей код уже використано");
      throw new Error(`Помилка підключення (HTTP ${res.status})`);
    }
  }
}
