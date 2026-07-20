// Cache-first (with ETag revalidation) for .vpk scene packages.
// Chrome's HTTP disk cache refuses bodies this large (per-entry size cap), so
// the regular ETag/304 flow still re-downloads the vpk on every reload; the
// Cache API has no such cap. Everything else falls through untouched to the
// normal HTTP cache. Registered from src/frontend.tsx with scope "/", which
// also covers the player iframe (/niLang/We3D_ra.html) — same origin.
const CACHE = "vpk-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function serveVpk(req) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(req.url);
  const headers = {};
  const etag = cached?.headers.get("etag");
  if (etag) headers["if-none-match"] = etag;
  try {
    const res = await fetch(req.url, { headers });
    if (res.status === 304 && cached) return cached;
    if (res.ok) {
      await cache.put(req.url, res.clone());
      return res;
    }
    return cached ?? res;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && url.pathname.endsWith(".vpk")) {
    e.respondWith(serveVpk(e.request));
  }
});
