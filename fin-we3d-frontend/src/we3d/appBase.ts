// Where this app is mounted, derived from the page's own URL.
//
// THE PROBLEM. Every engine asset reference is ROOT-ABSOLUTE: the player
// script (`/niLang/We3D_ra.js`), the engine data trees (`/niLang/data/…`,
// `/Vlk/data/…`, fetched by the engine itself off `NIAPP_CONFIG.baseUrl`) and
// the scene package (`/Siemens_138.vpk`). That is correct while the app owns
// its origin — `server.ts` serves exactly those paths at the root.
//
// It breaks the moment the app is served under a PATH PREFIX. westack mounts
// an external app at `/apps/<slug>/` and reverse-proxies it; the browser then
// asks the HOST for `/niLang/…` rather than `/apps/<slug>/niLang/…`, so every
// engine fetch 404s and the scene never boots.
//
// WHY NOT `<base href>`. It cannot fix this. The engine concatenates its data
// URLs into fully-absolute `https://host/…` strings before handing them to
// `FS.createPreloadedFile`, and an absolute URL ignores `<base>`.
//
// WHY DERIVED, NOT CONFIGURED. A build-time flag or env var would mean the
// bundle only works at the prefix it was built for, and would silently rot
// when the mount moves. Deriving from `location` costs nothing and makes the
// same bundle correct at the root and under any prefix.
//
// Standalone serving is UNCHANGED: every path the app serves at its own origin
// yields `""`, so `appUrl(x) === x` and `baseUrl` collapses to the bare origin,
// which is what the engine computes for itself anyway.

// WHAT THIS DOES *NOT* COVER — the iframe path (`src/App.tsx`, the event page
// at `/`, and the superseded `src/bms/BmsApp.tsx`). Those mount the player by
// pointing an iframe at `/niLang/We3D_ra.html`, and inside that frame the
// engine computes its OWN `baseUrl` from the frame's `location`: it searches
// the path for the literal substring `/bin/web-js`, does not find it, falls
// back to `""`, and fetches every data tree root-absolute. There is no hook to
// override `NIAPP_CONFIG` from outside a plain iframe, so prefixing only the
// frame's `src` would move the HTML and the .wasm while leaving the data
// fetches at the root — a half-fix that fails more confusingly than no fix.
//
// Making the iframe path prefix-safe means relocating the bundle to
// `<prefix>/niLang/bin/web-js/`, which is the engine's own native prefix
// mechanism (the marker it searches for). That is a build-layout change, and
// it is not needed: the app westack mounts is `/bms`, which uses the
// direct-mount path and is covered here. The event page is served standalone
// from its own origin, where none of this applies.

/** The app's own top-level routes (see `server.ts`), longest first so a
 * shorter route cannot shadow a longer one that ends with it. The event page
 * is `/` and is handled by the fall-through. */
const APP_ROUTES = ['/editor', '/bms'] as const;

/**
 * The path prefix this app is mounted under, without a trailing slash.
 * `""` when it owns the origin.
 *
 * Caveat, stated because it is invisible otherwise: this strips a trailing
 * app route, so a prefix whose LAST segment is itself an app route name
 * (mounting at `/apps/bms/`, say) would be mis-derived on the event page.
 * The real mount is `/apps/fin-we3d/`, and `appBase.test.ts` pins the case so
 * the failure is legible if anyone ever picks such a slug.
 */
export function appBase(pathname: string = window.location.pathname): string {
  // A base is only meaningful for an absolute path. Anything else — most
  // concretely `about:blank`, whose `pathname` is the bare string "blank" and
  // which is what a happy-dom test environment reports by default — must fall
  // back to no prefix rather than being treated as one. Without this guard the
  // scene package resolved to "blank/Siemens_138.vpk" under test, and would
  // resolve to garbage anywhere else `location` is not a real path.
  if (!pathname.startsWith('/')) return '';
  const p = pathname.replace(/\/+$/, '');
  for (const route of APP_ROUTES) {
    if (p === route) return '';
    if (p.endsWith(route)) return p.slice(0, -route.length);
  }
  return p;
}

/** Join a root-absolute asset path onto the app's mount prefix. */
export function appUrl(rootAbsolutePath: string, pathname?: string): string {
  return appBase(pathname) + rootAbsolutePath;
}
