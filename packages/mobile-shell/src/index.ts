export {
  configureMobileShell,
  getMobileShellConfig,
  mobileStorageKey,
  type MobileShellConfig,
} from "./config";

export {
  isNativeAndroidMobile,
  mobilePlatform,
  type MobileDownloadRecord,
  type MobilePlayerState,
  type StorageInfo,
} from "./platform/bridge";

export {
  MOBILE_ACCENTS,
  getMobileAccent,
  getMobileBgTheme,
  getWifiOnlyDownloads,
  initMobileTheme,
  setMobileAccent,
  setMobileBgTheme,
  setWifiOnlyDownloads,
  useIsTablet,
  type MobileAccent,
  type MobileBgTheme,
} from "./services/theme";

export {
  enqueueDownload,
  formatBytes,
  pauseDownload,
  removeDownload,
  resumeDownload,
  useOfflineDownloads,
} from "./services/downloads";

export { BrandMark } from "./components/BrandMark";
export { MobileDetailsView } from "./components/MobileDetailsView";
export { MobileDownloadsView } from "./components/MobileDownloadsView";
export { MobileHero } from "./components/MobileHero";
export { MobileNav, type MobileTab } from "./components/MobileNav";
export { MobilePlayer } from "./components/MobilePlayer";
export { MobileContinueCard, MobilePosterCard } from "./components/MobilePosterCard";
export { MobileSearchView } from "./components/MobileSearchView";
export { MobileSettingsModal } from "./components/MobileSettingsModal";
export { MobileSwimlane } from "./components/MobileSwimlane";
