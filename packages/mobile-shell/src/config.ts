export interface MobileShellConfig {
  storagePrefix: string;
  brandShort: string;
  brandTitle: string;
  appVersion: string;
}

let currentConfig: MobileShellConfig = {
  storagePrefix: "udx_mobile",
  brandShort: "UDX",
  brandTitle: "UDX.",
  appVersion: "0.1.0",
};

export function configureMobileShell(config: MobileShellConfig): void {
  currentConfig = { ...config };
}

export function getMobileShellConfig(): MobileShellConfig {
  return currentConfig;
}

export function mobileStorageKey(name: string): string {
  return `${currentConfig.storagePrefix}_${name}`;
}
