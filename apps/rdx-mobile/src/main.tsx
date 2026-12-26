import { render } from "preact";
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
mobilePlatform.notifyAppReady();
