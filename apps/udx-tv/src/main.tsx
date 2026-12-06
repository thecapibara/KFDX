import React from "react";
import ReactDOM from "react-dom/client";
import { configureTvApi, configureTvShell, initThemes } from "@kfdx/tv-shell";
import App from "./App";
import { api } from "./services/api";
import "./index.css";

configureTvShell({
  storagePrefix: "udx",
  brandShort: "UDX",
  brandTitle: "UDX-TV.",
  lunaServiceUri: "luna://com.udx.tv.service",
});
configureTvApi(api);

// Initialize theme variables and background mode
initThemes();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
