import type { HttpAdapter } from "./types";

let configuredHttp: HttpAdapter | null = null;

export function configureTvCoreHttp(adapter: HttpAdapter): void {
  configuredHttp = adapter;
}

export function getTvCoreHttp(): HttpAdapter {
  if (!configuredHttp) {
    throw new Error("tv-core HTTP adapter is not configured. Call configureTvCoreHttp() at startup.");
  }
  return configuredHttp;
}
