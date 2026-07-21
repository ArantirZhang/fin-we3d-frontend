// Pins the shell's single most expensive invariant: the We3D engine is
// created once and never recreated.
//
// The scene is a 62 MB package that takes up to 60 s to boot. If a future
// refactor makes the scene conditional on the active module — the obvious,
// natural thing to write — every navigation between a spatial and a data
// module silently costs the operator a full reload, and in a live demo
// produces a minute of black screen. Nothing in the type system prevents
// that; this test does.
//
// The iframe is gone: the player now boots into a <canvas> in this document
// (we3d/player.ts, we3d/We3DCanvas.tsx), so the invariant is expressed
// against the canvas element rather than an iframe's `src`. It is if anything
// sharper now — the WASM runtime has no teardown at all, so losing the canvas
// does not merely cost a reload, it strands a runtime holding a WebGL context
// that the next mount cannot recreate.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";

import type { PlayerParams } from "../we3d/player";

// The boot is stubbed at the `player` module — the singleton that would
// otherwise inject <script src="/niLang/We3D_ra.js"> and instantiate WASM.
// Stubbing here rather than stubbing `We3DCanvas` keeps the REAL canvas
// component in the tree, so the identity assertions below are made against
// the actual `<canvas id={WE3D_CANVAS_ID}>` the shell renders, and the params
// assertion follows the real SceneLayer → We3DCanvas → bootPlayer path
// instead of a stand-in for it.
//
// Every test file that depends on the player declares its own mock of it.
// `mock.module` in this Bun version patches the shared module registry for
// the whole `bun test` process, but a file's own top-level mock always wins
// during its own tests (both verified by hand), so declaring one here is what
// makes this file independent of the order test files happen to run in.
const boots: { canvas: HTMLCanvasElement; params: PlayerParams }[] = [];

mock.module("../we3d/player", () => ({
  bootPlayer: (canvas: HTMLCanvasElement, params: PlayerParams) => {
    boots.push({ canvas, params });
    return Promise.resolve();
  },
  onWe3dReady: (_fn: () => void) => () => {},
  onWe3dNotify: (_fn: (payload: unknown) => void) => () => {},
  resizePlayer: () => {},
  we3dCapi: () => null,
  isPlayerReady: () => false,
}));

const { WE3D_CANVAS_ID } = await import("../we3d/We3DCanvas");
const { SceneLayer } = await import("./SceneLayer");

afterEach(() => {
  cleanup();
  boots.length = 0;
});

function sceneCanvas(): HTMLCanvasElement {
  const el = document.getElementById(WE3D_CANVAS_ID);
  if (!(el instanceof HTMLCanvasElement)) throw new Error("scene canvas missing");
  return el;
}

describe("SceneLayer", () => {
  test("keeps the same canvas element across visibility changes", () => {
    const { rerender } = render(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    const first = sceneCanvas();

    // A spatial → data → spatial navigation, which is the exact sequence
    // that would remount a conditionally-rendered scene.
    rerender(<SceneLayer shown={false} live={true} slow={false} rect={null} />);
    expect(sceneCanvas()).toBe(first);

    rerender(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    expect(sceneCanvas()).toBe(first);
  });

  test("keeps the canvas in the document while hidden — it is hidden, never unmounted", () => {
    // The replacement for the old "never changes the iframe src" test. There
    // is no src to rewrite any more; the equivalent way to lose the engine is
    // to stop rendering the canvas while a data module is on top, so that is
    // what this pins.
    const { rerender } = render(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    const first = sceneCanvas();

    rerender(<SceneLayer shown={false} live={true} slow={false} rect={null} />);
    expect(sceneCanvas()).toBe(first);
    expect(first.isConnected).toBe(true);
  });

  test("re-geometry never replaces the canvas", () => {
    // Positioning is a style change, not a reparent. If a future refactor
    // renders the scene *inside* the module's slot element instead, the
    // canvas moves in the DOM and the engine is stranded — the WASM runtime
    // cannot be torn down or re-pointed at a new canvas.
    const { rerender } = render(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    const first = sceneCanvas();
    rerender(
      <SceneLayer
        shown={true}
        live={true}
        slow={false}
        rect={{ left: 10, top: 20, width: 300, height: 200 }}
      />,
    );
    expect(sceneCanvas()).toBe(first);
  });

  test("boots the engine exactly once across a full navigate-and-resize sequence", () => {
    // The identity assertions above catch a remount of the canvas; this
    // catches the other half — a second `bootPlayer` against the same or a
    // new canvas, which the singleton has to refuse and which means something
    // that must never unmount did.
    const { rerender } = render(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    rerender(<SceneLayer shown={false} live={true} slow={false} rect={null} />);
    rerender(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    rerender(
      <SceneLayer
        shown={true}
        live={true}
        slow={false}
        rect={{ left: 10, top: 20, width: 300, height: 200 }}
      />,
    );

    expect(boots).toHaveLength(1);
    expect(boots[0]!.canvas).toBe(sceneCanvas());
  });

  test("loads the scene package and enables the GPU airflow sim", () => {
    render(<SceneLayer shown={true} live={true} slow={false} rect={null} />);

    // These used to ride on the iframe's query string; with the player
    // running top-level they are handed to the module as params instead, so
    // the assertion moves to the boot arguments. Same contract: this scene
    // package, and the GPU airflow sim on.
    expect(boots).toHaveLength(1);
    expect(boots[0]!.params.OpenFile).toBe("/Siemens_138.vpk");
    expect(boots[0]!.params["vlk.airflow.gpu"]).toBe("1");

    // And it got there without anyone reaching for the real engine bundle —
    // a test that fetches this would pull in the 62 MB scene and WASM.
    expect(document.querySelector('script[src="/niLang/We3D_ra.js"]')).toBeNull();
  });

  test("hides from assistive technology when a data module is on top", () => {
    const { rerender, container } = render(<SceneLayer shown={false} live={true} slow={false} rect={null} />);
    const layer = container.querySelector(".scene-layer");
    // A visually hidden scene that still announces itself would put an
    // interactive canvas in the tab order behind an opaque module.
    expect(layer?.getAttribute("aria-hidden")).toBe("true");

    // React serialises `aria-hidden={false}` as the string "false" rather
    // than dropping the attribute, which is valid ARIA and means exactly
    // "not hidden" — so assert the value, not the attribute's absence.
    rerender(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    expect(container.querySelector(".scene-layer")?.getAttribute("aria-hidden")).toBe("false");
  });

  // Pins the "no full-screen veil" decision. If loading ever escapes the
  // scene layer again, every data module goes back to waiting out a 60 s 3D
  // boot it has no use for.
  test("reports loading only inside the scene area, and only while it is visible and not live", () => {
    const { rerender, container } = render(
      <SceneLayer shown={true} live={false} slow={false} rect={null} />,
    );
    const loading = container.querySelector(".scene-loading");
    expect(loading).not.toBeNull();
    // Contained by the scene layer — never a sibling that could cover the app.
    expect(container.querySelector(".scene-layer")?.contains(loading!)).toBe(true);

    // A data module is on top: the scene is hidden, so its loading state must
    // not be announced at all.
    rerender(<SceneLayer shown={false} live={false} slow={false} rect={null} />);
    expect(container.querySelector(".scene-loading")).toBeNull();

    // Booted: the indicator goes away.
    rerender(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    expect(container.querySelector(".scene-loading")).toBeNull();
  });

  test("says the scene is large once loading has run long", () => {
    const { container } = render(<SceneLayer shown={true} live={false} slow={true} rect={null} />);
    expect(container.querySelector(".scene-loading")?.textContent).toContain("62 MB");
  });

  // A module can claim a region for the scene (see sceneSlot.tsx). The layer
  // must adopt that geometry exactly — it previously re-centred and capped the
  // viewport at max-width, which left the scene inset inside the box the
  // module had reserved and overlapping the panels beside it.
  test("adopts a module's slot geometry, and drops back to the outlet without one", () => {
    const rect = { left: 200, top: 120, width: 900, height: 600 };
    const { rerender, container } = render(
      <SceneLayer shown={true} live={true} slow={false} rect={rect} />,
    );

    const layer = container.querySelector(".scene-layer") as HTMLElement;
    expect(layer.style.position).toBe("fixed");
    expect(layer.style.left).toBe("200px");
    expect(layer.style.top).toBe("120px");
    expect(layer.style.width).toBe("900px");
    expect(layer.style.height).toBe("600px");
    // `has-slot` is what removes the centring padding and the max-width cap.
    expect(layer.className).toContain("has-slot");

    rerender(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    const after = container.querySelector(".scene-layer") as HTMLElement;
    expect(after.getAttribute("style")).toBeFalsy();
    expect(after.className).not.toContain("has-slot");
  });

  test("marks itself shown only when asked to be", () => {
    const { rerender, container } = render(<SceneLayer shown={false} live={true} slow={false} rect={null} />);
    expect(container.querySelector(".scene-layer")?.className).not.toContain("is-shown");

    rerender(<SceneLayer shown={true} live={true} slow={false} rect={null} />);
    expect(container.querySelector(".scene-layer")?.className).toContain("is-shown");
  });
});
