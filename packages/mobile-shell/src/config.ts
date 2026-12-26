export interface MobileShellConfig {
  storagePrefix: string;
  brandShort: string;
  brandTitle: string;
  appVersion: string;
  devProxyPath: string;
  githubRepo: string;
  releaseTagPrefix: string;
  author: string;
}

let currentConfig: MobileShellConfig = {
  storagePrefix: "udx_mobile",
  brandShort: "UDX",
  brandTitle: "UDX.",
  appVersion: "0.1.4",
  devProxyPath: "/__kfdx_proxy",
  githubRepo: "thecapibara/KFDX",
  releaseTagPrefix: "udx-mobile-v",
  author: "justgl",
};

export function configureMobileShell(config: Partial<MobileShellConfig>): void {
  currentConfig = { ...currentConfig, ...config };
}

export function getMobileShellConfig(): MobileShellConfig {
  return currentConfig;
}

export function mobileStorageKey(name: string): string {
  return `${currentConfig.storagePrefix}_${name}`;
}
