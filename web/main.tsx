import React from "react";
import { createRoot } from "react-dom/client";
import { LIQUID_GLASS_PREF_KEY } from "../src/client/storage";
import App from "./App";
import "./styles.css";

// Apply the saved glass preference before first paint, instead of waiting for the ledger API call.
try {
  if (localStorage.getItem(LIQUID_GLASS_PREF_KEY) === "1") document.documentElement.dataset.glass = "true";
} catch {
  // Storage unavailable (private mode); the ledger value applies once loaded.
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Register the service worker for Web Push (daily cash reminder). Same-origin file in assets/sw.js.
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}
