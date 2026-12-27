import React from "react";
import ReactDOM from "react-dom/client";
import { configureDefaultSyncServerUrl } from "@kfdx/sync-core";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import { initThemes } from "./services/theme";
import { getEffectiveLabsState } from "./services/labs";

configureDefaultSyncServerUrl(import.meta.env.VITE_KFDX_SYNC_URL || "");

// Initialize theme variables, background mode, and RDX Labs Eco state
initThemes();
getEffectiveLabsState();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
