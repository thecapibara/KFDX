import { getVersion } from "@tauri-apps/api/app";

let cachedVersion: string | null = null;

/** Version baked in at build time from package.json. */
export function getBuildVersion(): string {
  return __APP_VERSION__;
}

/** Resolves the real runtime version from Tauri, falling back to the build version. */
export async function resolveAppVersion(): Promise<string> {
  if (cachedVersion) return cachedVersion;
  try {
    cachedVersion = await getVersion();
  } catch {
    cachedVersion = __APP_VERSION__;
  }
  return cachedVersion;
}
