export interface TvShellConfig {
  storagePrefix: string;
  brandShort: string;
  brandTitle: string;
  lunaServiceUri: string;
}

const config: TvShellConfig = {
  storagePrefix: "rdx",
  brandShort: "RDX",
  brandTitle: "RDX-TV.",
  lunaServiceUri: "luna://com.rdx.tv.service",
};

export function configureTvShell(partial: Partial<TvShellConfig>): void {
  Object.assign(config, partial);
}

export function getTvShellConfig(): Readonly<TvShellConfig> {
  return config;
}

export function storageKey(suffix: string): string {
  return `${config.storagePrefix}_${suffix}`;
}
