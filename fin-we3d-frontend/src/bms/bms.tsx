import { createRoot } from "react-dom/client";

import "@fontsource-variable/archivo";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
// The ten-module shell's design system. Supersedes ui/bms.css, which styled
// the single-screen operator view that `BmsApp` rendered; that component is
// kept for reference until the shell has been exercised in a live demo.
import "../ui/system.css";
import { AppShell } from "../shell/AppShell";
import { ErrorBoundary } from "../ui/ErrorBoundary";

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <AppShell />
  </ErrorBoundary>,
);

// Caches the .vpk in the Cache API — Chrome's HTTP cache won't hold a body
// that large, so without this every reload re-downloads the full scene.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
