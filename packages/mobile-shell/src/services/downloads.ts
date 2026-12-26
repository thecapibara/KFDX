import { useEffect, useState } from "react";
import { mobileStorageKey } from "../config";
import {
  isNativeAndroidMobile,
  mobilePlatform,
  type MobileDownloadRecord,
} from "../platform/bridge";

const EVENT_NAME = "kfdx-local-downloads-change";

function readLocal(): MobileDownloadRecord[] {
  try {
    const raw = localStorage.getItem(mobileStorageKey("downloads"));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocal(items: MobileDownloadRecord[]): void {
  try {
    localStorage.setItem(mobileStorageKey("downloads"), JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: items }));
  } catch {}
}

type NewDownloadInput = Omit<
  MobileDownloadRecord,
  "status" | "progress" | "bytesDownloaded" | "totalBytes" | "addedAt"
>;

export function enqueueDownload(record: NewDownloadInput): void {
  const full: MobileDownloadRecord = {
    ...record,
    status: isNativeAndroidMobile() ? "queued" : "completed",
    progress: isNativeAndroidMobile() ? 0 : 100,
    bytesDownloaded: 0,
    totalBytes: 0,
    addedAt: Math.floor(Date.now() / 1000),
  };
  const existing = readLocal().filter((i) => i.id !== full.id);
  writeLocal([full, ...existing]);
  if (isNativeAndroidMobile()) {
    mobilePlatform.downloads.start(full);
  }
}

export function enqueueBatchDownloads(records: NewDownloadInput[]): void {
  if (!records.length) return;
  const now = Math.floor(Date.now() / 1000);
  const fullList: MobileDownloadRecord[] = records.map((record, idx) => ({
    ...record,
    status: isNativeAndroidMobile() ? "queued" : "completed",
    progress: isNativeAndroidMobile() ? 0 : 100,
    bytesDownloaded: 0,
    totalBytes: 0,
    addedAt: now - idx,
  }));
  const ids = new Set(fullList.map((i) => i.id));
  const existing = readLocal().filter((i) => !ids.has(i.id));
  writeLocal([...fullList, ...existing]);
  if (isNativeAndroidMobile()) {
    for (const full of fullList) {
      mobilePlatform.downloads.start(full);
    }
  }
}

export function pauseDownload(id: string): void {
  const next = readLocal().map((i) =>
    i.id === id ? { ...i, status: "paused" as const } : i
  );
  writeLocal(next);
  mobilePlatform.downloads.pause(id);
}

export function resumeDownload(id: string): void {
  const next = readLocal().map((i) =>
    i.id === id ? { ...i, status: "downloading" as const } : i
  );
  writeLocal(next);
  mobilePlatform.downloads.resume(id);
}

export function removeDownload(id: string): void {
  writeLocal(readLocal().filter((i) => i.id !== id));
  mobilePlatform.downloads.remove(id);
}

export function clearAllDownloads(): void {
  writeLocal([]);
  mobilePlatform.downloads.clearCache();
}

export function useOfflineDownloads(): MobileDownloadRecord[] {
  const [items, setItems] = useState<MobileDownloadRecord[]>(() =>
    isNativeAndroidMobile() ? mobilePlatform.downloads.getAll() : readLocal()
  );

  useEffect(() => {
    const offNative = mobilePlatform.downloads.onUpdate((next) => {
      writeLocal(next);
      setItems(next);
    });
    const onLocal = (e: Event) => {
      const detail = (e as CustomEvent<MobileDownloadRecord[]>).detail;
      setItems(Array.isArray(detail) ? detail : readLocal());
    };
    window.addEventListener(EVENT_NAME, onLocal);
    return () => {
      offNative();
      window.removeEventListener(EVENT_NAME, onLocal);
    };
  }, []);

  return items;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 МБ";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} ГБ`;
  return `${Math.round(mb)} МБ`;
}
