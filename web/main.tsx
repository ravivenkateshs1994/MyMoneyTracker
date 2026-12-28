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
    navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.error("Service worker registration failed.", error);
    });
  });
}

function enableHomeScreenPullToRefresh(): void {
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!standalone || !("ontouchstart" in window)) return;

  const indicator = document.createElement("div");
  indicator.className = "pull-refresh-indicator";
  indicator.setAttribute("role", "status");
  indicator.setAttribute("aria-live", "polite");
  indicator.textContent = "Pull down to refresh";
  document.body.append(indicator);

  const threshold = 88;
  let startX: number | null = null;
  let startY: number | null = null;
  let pullDistance = 0;

  const pageAtTop = () =>
    Math.max(window.scrollY, document.documentElement.scrollTop, document.body.scrollTop) <= 0;
  const reset = () => {
    startX = null;
    startY = null;
    pullDistance = 0;
  };
  const hideIndicator = () => {
    indicator.classList.remove("visible");
    indicator.textContent = "Pull down to refresh";
  };

  window.addEventListener(
    "touchstart",
    (event) => {
      if (event.touches.length !== 1 || !pageAtTop()) {
        reset();
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, button, a, [contenteditable='true'], .sheet, .ios-wheel-col, .import-list")) {
        reset();
        return;
      }
      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
    },
    { passive: true },
  );

  window.addEventListener(
    "touchmove",
    (event) => {
      if (startX == null || startY == null || event.touches.length !== 1 || !pageAtTop()) return;
      const touch = event.touches[0];
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;
      if (deltaY <= 0 || Math.abs(deltaX) > deltaY) {
        hideIndicator();
        reset();
        return;
      }
      pullDistance = deltaY;
      if (pullDistance > 10) {
        event.preventDefault();
        indicator.classList.add("visible");
        indicator.textContent = pullDistance >= threshold ? "Release to refresh" : "Pull to refresh";
      }
    },
    { passive: false },
  );

  const endPull = () => {
    if (startY == null) return;
    const shouldRefresh = pullDistance >= threshold;
    reset();
    if (shouldRefresh) {
      indicator.textContent = "Refreshing…";
      window.location.reload();
    } else {
      hideIndicator();
    }
  };
  window.addEventListener("touchend", endPull, { passive: true });
  window.addEventListener(
    "touchcancel",
    () => {
      reset();
      hideIndicator();
    },
    { passive: true },
  );
}

enableHomeScreenPullToRefresh();
