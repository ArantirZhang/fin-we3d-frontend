// Builds the we3dExt pod artifacts from this repo:
//   1. res/js/we3dViewer-mixin.js   ← src/pod/we3dViewer-mixin.ts (iife)
//   2. res/web/editor/              ← src/editor/index.html (static bundle)
//   3. res/web/we3d/                ← player/ + engine/ release sync
// Then sanity-checks build.fan resDirs against the produced tree.
// Pod location: $WE3DEXT_DIR or ../../we3dExt relative to this repo.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const POD = resolve(ROOT, process.env.WE3DEXT_DIR ?? "../../we3dExt");
if (!existsSync(resolve(POD, "build.fan"))) {
  console.error(`we3dExt pod not found at ${POD} — set WE3DEXT_DIR`);
  process.exit(1);
}

// 1. mixin → res/js/we3dViewer-mixin.js (entry filename becomes the output name)
const mixin = await Bun.build({
  entrypoints: [resolve(ROOT, "src/pod/we3dViewer-mixin.ts")],
  format: "iife",
  target: "browser",
  outdir: resolve(POD, "res/js"),
});
if (!mixin.success) { console.error(mixin.logs.join("\n")); process.exit(1); }
console.log("mixin  →", resolve(POD, "res/js/we3dViewer-mixin.js"));

// 2. editor page → res/web/editor/ (clean rebuild; Bun emits relative ./chunk-* URLs)
const editorOut = resolve(POD, "res/web/editor");
rmSync(editorOut, { recursive: true, force: true });
const editor = await Bun.build({
  entrypoints: [resolve(ROOT, "src/editor/index.html")],
  target: "browser",
  outdir: editorOut,
  minify: true,
});
if (!editor.success) { console.error(editor.logs.join("\n")); process.exit(1); }
console.log("editor →", editorOut, `(${editor.outputs.length} files)`);

// 3. player release sync (deterministic mirror; vpks/ is left untouched)
const we3d = resolve(POD, "res/web/we3d");
const binDir = resolve(we3d, "Vlk/bin/web-js");
rmSync(binDir, { recursive: true, force: true });
mkdirSync(binDir, { recursive: true });
for (const f of ["We3D_ra.html", "We3D_ra.js", "We3D_ra.wasm"]) {
  cpSync(resolve(ROOT, "player", f), join(binDir, f));
}
for (const sibling of ["niLang", "Vlk"]) {
  const dst = resolve(we3d, sibling, "data");
  rmSync(dst, { recursive: true, force: true });
  cpSync(resolve(ROOT, "engine", sibling, "data"), dst, { recursive: true });
}
rmSync(resolve(we3d, "data-manifest.json"), { force: true });
console.log("player →", binDir);

// 4. resDirs sanity: every dir under res/web must appear in build.fan
//    (Fantom resDirs are non-recursive).
function dirsUnder(base: string): string[] {
  const out: string[] = [base];
  for (const e of readdirSync(base)) {
    const p = join(base, e);
    if (statSync(p).isDirectory()) out.push(...dirsUnder(p));
  }
  return out;
}
const fan = readFileSync(resolve(POD, "build.fan"), "utf8");
const missing = dirsUnder(resolve(POD, "res/web"))
  .map((d) => relative(POD, d) + "/")
  .filter((rel) => !fan.includes("`" + rel + "`"));
if (missing.length) {
  console.warn("WARNING — build.fan resDirs is missing:\n  " + missing.join("\n  "));
  process.exit(2);
}
console.log("build:pod OK");
