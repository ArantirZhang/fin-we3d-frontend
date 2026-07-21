// The 3D scene, mounted exactly once for the life of the application.
//
// ⚠️ INVARIANT: this component must never unmount, and its iframe's `src`
// must never change. The scene is a 62 MB package that takes up to 60 s to
// boot; remounting it mid-session costs the operator the entire load again
// and, in a demo, produces a minute of black screen at the worst moment.
//
// That is why visibility is driven by a CSS class rather than by conditional
// rendering, and why this sits in the shell as a sibling of the module outlet
// instead of inside any module. A module that wants the scene declares
// `spatial: true` in the registry; it does not render the scene itself.
//
// `shell/SceneLayer.test.tsx` pins this — it asserts the iframe element
// identity and its `src` both survive a spatial → data → spatial sequence.
import { memo, type CSSProperties } from "react";

import { We3DCanvas } from "../we3d/We3DCanvas";
import { appUrl } from "../we3d/appBase";
import type { PlayerParams } from "../we3d/player";
import type { SlotRect } from "./sceneSlot";

// Engine arguments. These used to be the iframe URL's query string; running
// the player top-level there is no separate URL to hang them on, so they are
// handed to the module directly (see we3d/player.ts). The app's own address
// bar stays clean.
//
// `OpenFile` goes through `appUrl` so the package resolves when the app is
// mounted under a path prefix (see we3d/appBase.ts). A value starting with
// `/` is used by the engine verbatim, so at the app's own origin this is
// byte-identical to the literal it replaced.
//
const SCENE_PARAMS: PlayerParams = {
  OpenFile: appUrl("/Siemens_138.vpk"),
  "vlk.airflow.gpu": "1",
};

//! `shown` toggles visibility only. Memoised on that single prop so a parent
//! re-render (which happens once a second from the plant clock) can never
//! reconcile the iframe into a different position in the tree.
export const SceneLayer = memo(function SceneLayer({
  shown,
  live,
  slow,
  rect,
}: {
  shown: boolean;
  live: boolean;
  slow: boolean;
  //! Where the active module wants the scene, in viewport coordinates. `null`
  //! means "no slot registered" and the scene fills the outlet as before.
  rect: SlotRect | null;
}) {
  // Positioned, not reparented. `position: fixed` is what lets viewport
  // coordinates from getBoundingClientRect be used directly; the layer still
  // paints inside the outlet's stacking context, so it stays behind the
  // module chrome.
  const style: CSSProperties | undefined = rect
    ? {
        position: "fixed",
        inset: "auto",
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        padding: 0,
      }
    : undefined;

  return (
    <div
      className={[
        "scene-layer",
        shown ? "is-shown" : "",
        // With a slot, the module has already decided the geometry — the
        // layer must not re-centre or cap it, or the scene sits inset inside
        // the box the module reserved.
        rect ? "has-slot" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      aria-hidden={!shown}
      style={style}
    >
      {/* The viewport wrapper is STRUCTURAL and unconditional. It centres and
          frames the scene, but it must never be added, removed or swapped
          based on state — reparenting the iframe reloads it, which costs the
          same 62 MB and 60 s as unmounting it outright. */}
      <div className="scene-viewport bezel">
        <We3DCanvas className="scene-frame" params={SCENE_PARAMS} />
      {/* Scoped to the scene's own area, never a full-screen veil.
          A veil over the whole app would make every module — including the
          nine that need nothing from the scene — wait out a 62 MB, up-to-60 s
          boot. Even the two spatial modules stay useful meanwhile: Live's
          roll-up and exception list are real data, and Graphics defaults to
          the 2D plan, which is not a scene view at all. So the chrome is
          always interactive and only the 3D viewport reports that it is still
          loading. */}
      {shown && !live && (
        <div className="scene-loading" role="status">
          <span className="scene-loading-bar" />
          <span className="cap">
            {slow ? "Still loading — 62 MB scene package" : "Loading 3D scene"}
          </span>
        </div>
      )}
      </div>
    </div>
  );
});
