// siemens-event server — Bun fullstack server.
//
//   bun run dev      → http://localhost:3000  (HMR for the React app)
//   bun run start    → production mode (no HMR)
//
// Routes:
//   /                       → the React app (src/index.html, bundled by Bun)
//   /bms                    → the datacenter BMS app (src/bms/index.html)
//   /niLang/<file>          → player/<file>  (VlkPlayerSA web release)
//   /Siemens_138.vpk        → assets/Siemens_138.vpk (?OpenFile target)
//   /<sibling>/data/...     → engine/<sibling>/data/...  (engine assets)
//
// The /niLang/ mount is LOAD-BEARING, not cosmetic: niLang's emscripten preRun
// only ever creates the in-VFS dir /Work/niLang, and NIAPP_CONFIG.exePath is
// derived from window.location.pathname — its parent dir must exist before
// preRun writes the dummy exe. Serving the bundle under any other prefix
// makes the app throw before boot. See Vlk/serve-vlkplayer-web.ts for the
// full rationale.
//
// Engine data: the player fetches a small set of engine assets over HTTP at
// runtime (/niLang/data/..., /Vlk/data/...). Those live self-contained under
// engine/. To (re)harvest them from a workspace checkout, run with
//   DATA_FALLBACK=/path/to/workspace bun server.ts
// — missing engine files are then served from the workspace and logged as
// "[fallback] <path>"; copy the logged paths into engine/ (see README).
import { resolve, sep } from "node:path";

import bms from "./src/bms/index.html";
import editor from "./src/editor/index.html";
import index from "./src/index.html";
import { proxyWestack } from "./src/we3d/westackProxy";

const ROOT = import.meta.dir;
const PLAYER_DIR = resolve(ROOT, "player");
const ASSETS_DIR = resolve(ROOT, "assets");
const ENGINE_DIR = resolve(ROOT, "engine");
const DATA_FALLBACK = process.env.DATA_FALLBACK; // workspace root, dev-only
const PORT = Number(process.env.PORT ?? 9902);
const WESTACK_URL = process.env.WESTACK_URL ?? "http://localhost:4000";
const WESTACK_TOKEN = process.env.WESTACK_TOKEN; // knowledge:write wat_ token; server-side only

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".vpk": "application/octet-stream",
  ".cgo": "application/octet-stream",
  ".cgl": "application/octet-stream",
  ".dds": "image/vnd.ms-dds",
  ".tga": "image/x-tga",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".png": "image/png",
  ".xml": "application/xml",
  ".json": "application/json",
};

function mimeFor(path: string): string {
  return MIME[path.slice(path.lastIndexOf("."))] ?? "application/octet-stream";
}

// Caching: ETag revalidation by default — the browser keeps every file
// (vpk/wasm/engine data) and re-downloads only when size+mtime changed, so a
// re-exported Siemens_138.vpk or a swapped player build is picked up on the
// next reload. Set CACHE_MAX_AGE=<seconds> (e.g. 86400 for event day) to skip
// even the revalidation requests; only do that when the files won't change.
const CACHE_MAX_AGE = Number(process.env.CACHE_MAX_AGE ?? 0);
const CACHE_CONTROL =
  CACHE_MAX_AGE > 0 ? `public, max-age=${CACHE_MAX_AGE}` : "no-cache";

async function serveFile(
  absPath: string,
  urlPath: string,
  req: Request,
): Promise<Response | null> {
  const f = Bun.file(absPath);
  if (!(await f.exists())) return null;
  const etag = `W/"${f.size.toString(16)}-${f.lastModified.toString(16)}"`;
  const headers = {
    "content-type": mimeFor(urlPath),
    "cache-control": CACHE_CONTROL,
    etag,
    "last-modified": new Date(f.lastModified).toUTCString(),
  };
  if (req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(f, { headers });
}

// resolve() treats an absolute second argument as a full replacement for the
// base dir, so reject absolute rests and re-check containment after resolving.
function containedResolve(baseDir: string, rest: string): string | null {
  if (rest.startsWith("/")) return null;
  const resolved = resolve(baseDir, rest);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + sep)) return null;
  return resolved;
}

const server = Bun.serve({
  port: PORT,
  hostname: process.env.HOST ?? "localhost",
  routes: {
    "/": index,
    "/bms": bms,
    "/editor": editor,
  },
  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
  async fetch(req) {
    const pathname = decodeURIComponent(new URL(req.url).pathname);
    if (pathname.includes("..")) return new Response("forbidden", { status: 403 });

    // westack REST proxy: /westack/api/... → ${WESTACK_URL}/api/... (server-side token)
    const westackRes = await proxyWestack(req, { url: WESTACK_URL, token: WESTACK_TOKEN });
    if (westackRes) return westackRes;

    // Service worker (Cache API layer for the .vpk — see sw.js)
    if (pathname === "/sw.js") {
      const res = await serveFile(resolve(ROOT, "sw.js"), pathname, req);
      if (res) return res;
    }

    // The scene package (?OpenFile=/Siemens_138.vpk)
    if (pathname === "/Siemens_138.vpk") {
      const res = await serveFile(resolve(ASSETS_DIR, "Siemens_138.vpk"), pathname, req);
      if (res) return res;
    }

    // Player bundle: /niLang/<file> → player/<file>.
    // /niLang/data/... is NOT the bundle — fall through to the engine-data
    // route below.
    const prefix = "/niLang/";
    if (pathname.startsWith(prefix)) {
      const rest = pathname.slice(prefix.length);
      if (!rest.startsWith("data/")) {
        const abs = containedResolve(PLAYER_DIR, rest);
        if (!abs) return new Response("forbidden", { status: 403 });
        const res = await serveFile(abs, pathname, req);
        if (res) return res;
      }
    }

    // Engine assets: /<sibling>/data/... → engine/<sibling>/data/...
    if (/^\/[^/]+\/data\//.test(pathname)) {
      const abs = containedResolve(ENGINE_DIR, pathname.slice(1));
      if (!abs) return new Response("forbidden", { status: 403 });
      const res = await serveFile(abs, pathname, req);
      if (res) return res;
      if (DATA_FALLBACK) {
        const fb = containedResolve(resolve(DATA_FALLBACK), pathname.slice(1));
        if (fb) {
          const fres = await serveFile(fb, pathname, req);
          if (fres) {
            console.log(`[fallback] ${pathname}`);
            return fres;
          }
        }
      }
    }

    console.log(`[404] ${pathname}`);
    // no-store so a stale 404 from an earlier run never sticks in the cache
    return new Response("not found: " + pathname, {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  },
});

console.log(`siemens-event on http://localhost:${server.port}`);
if (DATA_FALLBACK) console.log(`  engine-data fallback: ${DATA_FALLBACK}`);
