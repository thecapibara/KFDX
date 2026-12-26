import React from "react";
import ReactDOM from "react-dom/client";
import { configureTvCoreHttp } from "@kfdx/tv-core";
import { configureTvApi, configureTvShell, initThemes, platform } from "@kfdx/tv-shell";
import App from "./App";
import { api } from "./services/api";
import "./index.css";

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
