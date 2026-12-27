import { render } from "preact";
import { configureDefaultSyncServerUrl } from "@kfdx/sync-core";
import { configureTvCoreHttp } from "@kfdx/tv-core";
import {
  MobileErrorBoundary,
  configureMobileShell,
  initMobileTheme,
  mobilePlatform,
} from "@kfdx/mobile-shell";
import pkg from "../package.json";
import App from "./App";
import "./index.css";

configureDefaultSyncServerUrl(import.meta.env.VITE_KFDX_SYNC_URL || "");

configureMobileShell({
  storagePrefix: "rdx_mobile",
  brandShort: "RDX",
  brandTitle: "RDX.",
  appVersion: pkg.version,
  devProxyPath: "/__kfdx_proxy",
  githubRepo: "thecapibara/KFDX",
  releaseTagPrefix: "rdx-mobile-v",
  author: "justgl",
});

configureTvCoreHttp(mobilePlatform.http);
initMobileTheme();

const root = document.getElementById("root");
if (root) {
  render(
    <MobileErrorBoundary>
      <App />
    </MobileErrorBoundary>,
    root
  );
}
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    mobilePlatform.notifyAppReady();
  });
});
