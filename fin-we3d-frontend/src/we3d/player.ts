// Boots the We3D player directly into a canvas in this document — no iframe.
//
// WHY THIS IS A MODULE-LEVEL SINGLETON, NOT A HOOK.
// The player is an emscripten WASM module. It has no teardown: once
// `createDefaultNiModule` runs, the runtime, its GL context, its VFS and its
// global listeners exist for the life of the page. Calling it twice creates a
// second engine fighting the first over the same canvas and WebGL context.
// React will absolutely try: StrictMode double-invokes effects on purpose.
// So the boot lives here, guarded by a promise created at most once, and the
// React component is a thin shell over it.
//
// WHAT THE `/niLang/` MOUNT POINT IS FOR (do not move the script).
// Emscripten derives `scriptDirectory` from the URL of the script that
// loaded it (`new URL(".", _scriptName)`), and fetches the `.wasm` and its
// runtime data relative to that. Serving the bundle anywhere else silently
// changes where those fetches go. The engine's in-VFS layout (`/Work/niLang`)
// is a fixed literal and is NOT affected — that part of the old iframe-era
// note was over-cautious.
//
// HOW PARAMS REACH THE ENGINE WITHOUT AN IFRAME URL.
// In the iframe build, `OpenFile` rode on the frame's own query string, which
// the engine read via `GetParamsAsObject(location.search)`. Running top-level
// there is no separate URL to put it on, and polluting the app's address bar
// with engine arguments would be a poor trade. `GetParamsAsObject` seeds
// itself from `Module["Params"]` before merging `location.search`, so params
// are passed as an object instead — same effect, app URL untouched.

import { appBase, appUrl } from "./appBase";

// Root-absolute at the app's own origin, prefixed when the app is mounted
// under a path (see we3d/appBase.ts). Emscripten derives `scriptDirectory`
// from THIS url in order to fetch the `.wasm`, so prefixing the script also
// moves the `.wasm` fetch — which is what we want, and why the binary needs
// no separate handling. Resolved lazily: `location` must be read at boot, not
// at import, so a test can import this module without a browser URL.
const PLAYER_SCRIPT = "/niLang/We3D_ra.js";

//! Engine params. `OpenFile` is the scene package; the rest are engine
//! properties forwarded verbatim via NIAPP_CAPI.SetProperty.
export type PlayerParams = Record<string, string>;

export type EntityRow = {
  name: string;
  class: string;
  childCount: number;
  enabled: boolean;
};
export type EntityProperty = { name: string; value: string };

//! Camera snapshot for page-side projection: row-vector `view * proj` (16
//! floats) + render-target viewport, the same shape as the desktop
//! `we3d.camera` envelope (Vlk reference.md §10f).
export type CameraSnapshot = { viewProj: number[]; viewport: number[] };

export type We3DCapi = {
  EntityChildren: (name?: string) => EntityRow[] | null;
  EntityProperties: (name: string) => EntityProperty[] | null;
  EntitySetEnabled: (name: string, enabled: number) => void;
  EntitySetProperty: (name: string, key: string, value: unknown) => void;
  EntitySendMessage: (msg: number, name: string, varA?: unknown, varB?: unknown) => void;
  IsInitialized: () => boolean;
  Initialize: () => void;
  MSG: Record<string, number>;
  EntityGetChildren?: (name: string) => string;
  //! Raw string property read; "" for unset/unknown (cwrap'd by Initialize).
  EntityGetProperty?: (name: string, key: string) => string;
  //! Whole entity subtree ({name, class, children:[...]} — array of roots for "").
  EntityTree?: (name?: string) => unknown;
  //! null before a level with a Camera entity has loaded.
  CameraViewProj?: () => CameraSnapshot | null;
  //! 1 = entity + all ancestors enabled, 0 = disabled somewhere, -1 = unknown.
  EntityAbsoluteEnabled?: (name: string) => number;
};

type NiModule = {
  NIAPP?: { SetCanvasSize?: (canvas: HTMLCanvasElement, w: number, h: number) => void };
  WE3D_CAPI?: We3DCapi;
  canvas?: HTMLCanvasElement;
  callMain: () => void;
  setStatus: (text: string) => void;
};

declare global {
  interface Window {
    createDefaultNiModule?: (config: Record<string, unknown>) => Promise<NiModule>;
    //! The engine assigns this itself during init; kept for parity with the
    //! iframe build and for console debugging.
    WE3D_CAPI?: We3DCapi;
  }
}

type Listener = (payload: unknown) => void;

const notifyListeners = new Set<Listener>();
const readyListeners = new Set<() => void>();

let capi: We3DCapi | null = null;
let ready = false;
let booting: Promise<void> | null = null;
let module: NiModule | null = null;
//! The canvas the first boot claimed. Recorded synchronously so a second
//! boot attempt is detectable before the module exists.
let bootCanvas: HTMLCanvasElement | null = null;

//! The live CAPI, or null while the bridge is not up.
//!
//! `EntityGetChildren` is cwrap'd by `Initialize()`, so the WE3D_CAPI object
//! can exist while its methods do not. Callers that write to the scene use
//! this to distinguish a delivered write from one silently swallowed.
export function we3dCapi(): We3DCapi | null {
  if (!capi) return null;
  return typeof capi.EntityGetChildren === "function" ? capi : null;
}

export function isPlayerReady(): boolean {
  return ready && we3dCapi() !== null;
}

//! Engine → app messages (NotifyHostWindow payloads, already JSON-parsed).
//! In the iframe build these arrived as window messages; now they are a
//! direct callback, so there is no postMessage hop and no origin filtering
//! to get wrong.
export function onWe3dNotify(fn: Listener): () => void {
  notifyListeners.add(fn);
  return () => notifyListeners.delete(fn);
}

//! Frame-synced camera stream. The engine pushes one snapshot per rendered
//! frame IN WHICH THE CAMERA CHANGED (dirty-checked engine-side), dispatched
//! synchronously from its render path — so a listener that repositions DOM
//! from it paints in the same frame as the render that used this camera.
//! Overlays should prefer this over polling `CameraViewProj()` from their own
//! rAF loop, which always trails the render by a frame or more.
const cameraListeners = new Set<(cam: CameraSnapshot) => void>();
let latestCamera: CameraSnapshot | null = null;

//! Last pushed snapshot (null before the first camera frame, or on an SDK
//! that predates the push — fall back to polling `CameraViewProj()` then).
export function latestCameraSnapshot(): CameraSnapshot | null {
  return latestCamera;
}

export function onWe3dCameraFrame(fn: (cam: CameraSnapshot) => void): () => void {
  cameraListeners.add(fn);
  return () => cameraListeners.delete(fn);
}

//! Engine-computed tag screen positions: BimPrimitive projects its tags'
//! world anchors in C++ while the frame renders and pushes the FINAL 2D
//! coordinates (render-target px + the viewport to scale by) whenever the
//! camera, its own transform, the tag list, or the node filter changed. The
//! page applies them verbatim — no page-side projection.
export type TagScreenPush = {
  entity: string;
  viewport: number[];
  tags: { node: string; x: number; y: number }[];
};
const tagPosListeners = new Set<(p: TagScreenPush) => void>();

export function onWe3dTagPositions(fn: (p: TagScreenPush) => void): () => void {
  tagPosListeners.add(fn);
  return () => tagPosListeners.delete(fn);
}

//! Fires once, after the engine's first rendered frame. Subscribing after
//! that point invokes immediately, so a late-mounting consumer cannot miss it.
export function onWe3dReady(fn: () => void): () => void {
  if (ready) {
    fn();
    return () => {};
  }
  readyListeners.add(fn);
  return () => readyListeners.delete(fn);
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existing) {
      if (window.createDefaultNiModule) resolve();
      else existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error(`failed to load ${src}`)), {
        once: true,
      });
      return;
    }
    const el = document.createElement("script");
    el.src = src;
    el.async = true;
    el.addEventListener("load", () => resolve(), { once: true });
    el.addEventListener("error", () => reject(new Error(`failed to load ${src}`)), { once: true });
    document.head.appendChild(el);
  });
}

//! Boot the engine into `canvas`. Safe to call repeatedly: the first call
//! wins and every later one returns the same promise. A second call with a
//! DIFFERENT canvas is a bug (the engine cannot be re-pointed), so it warns
//! loudly rather than failing silently or corrupting the GL context.
export function bootPlayer(canvas: HTMLCanvasElement, params: PlayerParams): Promise<void> {
  if (booting) {
    // Compare against the canvas recorded at the FIRST call, not
    // `module?.canvas` — `module` is only assigned once boot resolves, so
    // checking it would stay silent for the whole 60 s startup, which is
    // precisely the window in which a stray remount is most likely and least
    // obvious.
    if (bootCanvas && bootCanvas !== canvas) {
      console.error(
        "[we3d] bootPlayer called with a second canvas. The engine cannot be moved " +
          "or re-created; the original canvas is still the live one. This means a " +
          "component that must never unmount was unmounted.",
      );
    }
    return booting;
  }
  bootCanvas = canvas;

  booting = loadScript(appUrl(PLAYER_SCRIPT)).then(() => {
    const create = window.createDefaultNiModule;
    if (!create) throw new Error("[we3d] createDefaultNiModule missing after script load");

    canvas.addEventListener(
      "webglcontextlost",
      (e) => {
        // The iframe build raised an alert() here. A modal would freeze the
        // whole operator app — and per the browser-automation constraints in
        // this project, a dialog also blocks every subsequent interaction.
        e.preventDefault();
        console.error("[we3d] WebGL context lost — the scene needs a page reload.");
      },
      false,
    );

    return create({
      UseInput: true,
      preRun: [],
      postRun: [],
      // Seeds GetParamsAsObject ahead of location.search — this is what
      // replaces the iframe's query string.
      Params: params,

      // ⚠️ THE LOAD-BEARING LINE. Do not remove; the engine aborts without it.
      //
      // The engine derives its in-VFS executable path from the PAGE's URL:
      //
      //   exePath = "/Work" + window.location.pathname   (minus a /bin/web-js base)
      //
      // and then resolves each module's data directory relative to it. Served
      // in an iframe at /niLang/We3D_ra.html that yielded
      // "/Work/niLang/We3D_ra.html", which lands the niUI data where preRun
      // actually creates it (/Work/niLang/data/...). Running top-level the
      // page is /bms, so exePath became "/Work/bms" and the engine panicked
      // looking for "/Work/niLang/niLang/data/niUI".
      //
      // `_moduleLib` builds NIAPP_CONFIG as Object.assign({}, defaults,
      // Module["NIAPP_CONFIG"]) — overrides win — so the fix is to pin
      // exePath to exactly the value the iframe build produced, rather than
      // to reverse-engineer the resolution. This is why the app's URL no
      // longer constrains where the player can be mounted: any route can host
      // the canvas now, because the engine is no longer reading the route.
      //
      // It must stay consistent with where the bundle is served (/niLang/),
      // which is also what emscripten's scriptDirectory uses to fetch the
      // .wasm. Move one, move both.
      // VERIFIED BY A/B ON THIS BUILD — do not drop it without re-testing.
      // Same bundle, only this line toggled, app served at /bms:
      //   without → "I/exePath: /Work/bms"                → EXC PANIC, engine aborts
      //   with    → "I/exePath: /Work/niLang/We3D_ra.html" → renders
      //
      // A reference integration (the-venetian NiPlayer.tsx) omits this and
      // works. That is a DIFFERENT engine build (994 KB, 2025-07) from the one
      // here (712 KB, 2026-07), so its path derivation is not evidence about
      // this one. Re-run the A/B after any player upgrade; if a newer build
      // stops needing this, delete it rather than carrying it forever.
      // `exePath` — see the note above; do not remove.
      //
      // `baseUrl` — THE SECOND LOAD-BEARING LINE, and it only matters when the
      // app is mounted under a path prefix. The engine computes its own
      // `baseUrl` by searching `location.pathname` for the literal substring
      // `/bin/web-js`; running top-level the page is `/bms`, there is no such
      // marker, so it falls back to `""` and fetches every engine data tree
      // ROOT-absolute (`/niLang/data/niUI`, `/Vlk/data/niPainter`). At the
      // app's own origin that is correct and this override is a no-op —
      // `appBase()` returns `""`, so this is exactly `location.origin`, which
      // is what the engine would have computed. Under a prefix it is the
      // difference between the scene booting and every asset 404ing.
      //
      // `<base href>` cannot substitute: the engine concatenates these into
      // fully-absolute URLs before use, and absolute URLs ignore `<base>`.
      NIAPP_CONFIG: {
        exePath: "/Work/niLang/We3D_ra.html",
        baseUrl: window.location.origin + appBase(),
      },
      notifyHostHandlers: {
        FirstRenderVlkPlayer: (aModule: NiModule) => {
          capi = aModule.WE3D_CAPI ?? null;
          if (capi && !capi.IsInitialized()) capi.Initialize();
          window.WE3D_CAPI = capi ?? undefined;
          ready = true;
          for (const fn of readyListeners) fn();
          readyListeners.clear();
        },
        BimTagPositions: (_aModule: NiModule, payload: string) => {
          // Hot path (one call per changed frame): parse and fan out; a
          // listener throwing must not take down the engine's render loop.
          let push: TagScreenPush;
          try {
            push = JSON.parse(payload) as TagScreenPush;
          } catch {
            return;
          }
          for (const fn of tagPosListeners) {
            try {
              fn(push);
            } catch (err) {
              console.error("[we3d] tag-positions listener threw:", err);
            }
          }
        },
        VlkPlayerCameraFrame: (_aModule: NiModule, payload: string) => {
          // Hot path (one call per camera-changed frame): parse, store, fan
          // out. A listener throwing must not take down the engine's render
          // loop, which is the caller here.
          let cam: CameraSnapshot;
          try {
            cam = JSON.parse(payload) as CameraSnapshot;
          } catch {
            return;
          }
          latestCamera = cam;
          for (const fn of cameraListeners) {
            try {
              fn(cam);
            } catch (err) {
              console.error("[we3d] camera-frame listener threw:", err);
            }
          }
        },
        NotifyHostWindow: (_aModule: NiModule, payload: string) => {
          // The engine hands this over as a JSON string. A malformed payload
          // must not take down the render loop's caller.
          let parsed: unknown;
          try {
            parsed = JSON.parse(payload);
          } catch {
            console.warn("[we3d] unparseable NotifyHostWindow payload:", payload);
            return;
          }
          for (const fn of notifyListeners) {
            try {
              fn(parsed);
            } catch (err) {
              console.error("[we3d] notify listener threw:", err);
            }
          }
        },
        ShowWindow: (aModule: NiModule) => {
          if (aModule.canvas) aModule.canvas.style.display = "block";
        },
        HideWindow: (aModule: NiModule) => {
          if (aModule.canvas) aModule.canvas.style.display = "none";
        },
        OpenUrl: (_aModule: NiModule, payload: string) => {
          // Never navigate the operator app away on the engine's say-so.
          console.warn("[we3d] engine requested OpenUrl, ignored:", decodeURIComponent(payload));
        },
      },
      print: (text: string) => console.log(text),
      printErr: (text: string) => console.error(text),
      canvas,
      setStatus: () => {},
      totalDependencies: 0,
      monitorRunDependencies: () => {},
    })
      .then((aModule: NiModule) => {
        module = aModule;
        aModule.callMain();
      })
      .catch((err: unknown) => {
        console.error("[we3d] module creation failed:", err);
        throw err;
      });
  });

  return booting;
}

//! Tell the engine the canvas changed size. The engine installs its own
//! window-resize handling, but this canvas is sized by a CSS grid that
//! changes independently of the window (the scene slot), so container
//! resizes have to be forwarded or the render keeps its first viewport.
//!
//! ⚠️ Deliberately does NOT write `canvas.width`/`canvas.height`. Those are
//! the WebGL drawing buffer, which the engine owns: assigning them
//! reallocates and clears the buffer behind its back and leaves its internal
//! viewport disagreeing with reality — the symptom is a canvas that is
//! correctly sized, has a live GL context and an initialised CAPI, and draws
//! nothing at all. `SetCanvasSize` is the engine's own entry point (it is
//! what the stock player calls) and it updates both sides together.
//!
//! No-ops until the module exists, so callers may fire it during mount.
export function resizePlayer(canvas: HTMLCanvasElement): void {
  const setSize = module?.NIAPP?.SetCanvasSize;
  if (!setSize) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  setSize.call(module!.NIAPP, canvas, Math.round(rect.width), Math.round(rect.height));
}
