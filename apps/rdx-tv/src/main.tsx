import React from "react";
import ReactDOM from "react-dom/client";
import { configureDefaultSyncServerUrl } from "@kfdx/sync-core";
import { configureTvCoreHttp } from "@kfdx/tv-core";
import { configureTvApi, configureTvShell, initThemes, platform } from "@kfdx/tv-shell";
import App from "./App";
import { api } from "./services/api";
import "./index.css";

configureDefaultSyncServerUrl(import.meta.env.VITE_KFDX_SYNC_URL || "");

configureTvShell({
  storagePrefix: "rdx",
  brandShort: "RDX",
  brandTitle: "RDX-TV.",
  lunaServiceUri: "luna://com.rdx.tv.service",
});
configureTvCoreHttp(platform.http);
configureTvApi(api);

// Initialize theme variables and background mode
initThemes();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
