import { createRoot } from "react-dom/client";

import "@fontsource-variable/archivo";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "../ui/bms.css";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { BmsApp } from "./BmsApp";

createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <BmsApp />
  </ErrorBoundary>,
);

// Caches the .vpk in the Cache API — Chrome's HTTP cache won't hold a body
// that large, so without this every reload re-downloads the full scene.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
