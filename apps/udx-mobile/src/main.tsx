import React from "react";
import ReactDOM from "react-dom/client";
import { configureTvCoreHttp } from "@kfdx/tv-core";
import {
  configureMobileShell,
  initMobileTheme,
  mobilePlatform,
} from "@kfdx/mobile-shell";
import App from "./App";
import "./index.css";

configureTvCoreHttp(mobilePlatform.http);
configureMobileShell({
  storagePrefix: "udx_mobile",
  brandShort: "UDX",
  brandTitle: "UDX.",
  appVersion: "0.1.0",
});
initMobileTheme();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Release native Android SplashScreen after first React frame
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    mobilePlatform.notifyAppReady();
  });
});
