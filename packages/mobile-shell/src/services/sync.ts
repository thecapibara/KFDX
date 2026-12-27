import {
  SyncEngine,
  browserFetchAdapter,
  type SyncHttpRequest,
  type SyncNamespace,
  type SyncSnapshot,
} from "@kfdx/sync-core";
import { getMobileShellConfig } from "../config";
import { isNativeAndroidMobile, mobilePlatform } from "../platform/bridge";

export interface MobileSyncStorageAdapter {
  readLocal: () => SyncSnapshot;
  writeLocal: (merged: SyncSnapshot) => void;
}

export function createMobileSyncController(
  namespace: SyncNamespace,
  storage: MobileSyncStorageAdapter,
  explicitStoragePrefix?: string
): SyncEngine {
  const storagePrefix = explicitStoragePrefix || getMobileShellConfig().storagePrefix;

  return new SyncEngine({
    storagePrefix,
    namespace,
    http: async (req: SyncHttpRequest) => {
      if (!isNativeAndroidMobile() || req.url.startsWith("/")) {
        return browserFetchAdapter(req);
      }
      const res = await mobilePlatform.http.request({
        url: req.url,
        method: req.method,
        headers: req.headers,
        body: req.body,
        timeoutMs: req.timeoutMs,
      });
      return { ok: res.ok, status: res.status, text: res.text };
    },
    readLocal: async () => storage.readLocal(),
    writeLocal: async (merged) => {
      storage.writeLocal(merged);
    },
  });
}
