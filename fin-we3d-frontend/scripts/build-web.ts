// Builds the fin-we3d app to a STATIC tree servable under a path prefix.
//
//   bun run build   → dist/
//
// westack mounts this at /apps/fin-we3d/ and serves dist/ from disk. The app is
// already prefix-aware (see src/we3d/appBase.ts — it derives its mount prefix
// from location.pathname and pins NIAPP_CONFIG.baseUrl accordingly), so all we
// have to do is reproduce server.ts's URL→file layout inside dist/ so those
// derived paths resolve:
//
//   dist/                       ← src/index.html        (event page,  "/")
//   dist/bms/                   ← src/bms/index.html     ("/bms")
//   dist/editor/                ← src/editor/index.html  ("/editor")
//   dist/niLang/<bundle files>  ← player/                (server: /niLang/<file>)
//   dist/niLang/data, Vlk/data  ← engine/<x>/data        (server: /<x>/data/...)
//   dist/Siemens_138.vpk        ← assets/Siemens_138.vpk (server: /Siemens_138.vpk)
//   dist/sw.js                  ← sw.js
//
// KNOWN LIMITATION (documented, not fixed here): src/we3d/westack.ts calls
// "/westack/api", which only exists via server.ts's dev proxy. Served
// statically there is no proxy, so westack-backed data (scene bindings) will
// 404 until the app calls same-origin "/api" directly. The 3D scene — player,
// engine data, and the .vpk — is all static and renders without it.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DIST = resolve(ROOT, "dist");

rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });

// 1. SPA HTML entries — each to its OWN dir so /apps/fin-we3d/<route> resolves
//    to <route>/index.html. Bun emits relative ./chunk-* URLs (prefix-safe) and
//    a production build carries no /_bun/ dev-namespace, which is what westack's
//    publish check requires.
const entries: Array<readonly [string, string]> = [
  ["src/index.html", DIST],
  ["src/bms/index.html", resolve(DIST, "bms")],
  ["src/editor/index.html", resolve(DIST, "editor")],
];
for (const [entry, outdir] of entries) {
  const out = await Bun.build({
    entrypoints: [resolve(ROOT, entry)],
    outdir,
    target: "browser",
    minify: true,
  });
  if (!out.success) {
    console.error(`build failed for ${entry}:\n${out.logs.join("\n")}`);
    process.exit(1);
  }
  console.log(`bundled ${entry} → ${outdir} (${out.outputs.length} files)`);
}

// 2. Runtime asset trees, laid out to match server.ts's URL mapping.
//    /niLang/<file> → player/<file>  (We3D_ra.html/js/wasm, loading gif)
cpSync(resolve(ROOT, "player"), resolve(DIST, "niLang"), { recursive: true });
//    /<x>/data/... → engine/<x>/data  (engine data trees fetched off baseUrl)
for (const sib of ["niLang", "Vlk"]) {
  const src = resolve(ROOT, "engine", sib, "data");
  if (existsSync(src)) cpSync(src, resolve(DIST, sib, "data"), { recursive: true });
}
//    /Siemens_138.vpk → assets/Siemens_138.vpk  (?OpenFile scene package)
cpSync(resolve(ROOT, "assets", "Siemens_138.vpk"), resolve(DIST, "Siemens_138.vpk"));
//    /sw.js (root-absolute registration; served here for when it's mount-aware)
if (existsSync(resolve(ROOT, "sw.js"))) cpSync(resolve(ROOT, "sw.js"), resolve(DIST, "sw.js"));

console.log("build → dist/ OK");
