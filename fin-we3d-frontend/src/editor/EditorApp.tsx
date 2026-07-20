import { useCallback, useEffect, useMemo, useState } from "react";

import { WE3D_FRAME_ID } from "../we3d/capi";
import { EntityTreePanel } from "../we3d/EntityTreePanel";
import { SET_EDIT_MODE } from "../we3d/protocol";

// Player URL: explicit ?player= wins; on the dev server (/editor route) the
// player is mounted at /niLang/; in the pod the page sits at
// <pod>/res/web/editor/index.html so the release-layout player is a sibling
// tree away (its /bin/web-js pathname makes the engine self-derive baseUrl).
function sceneUrl(params: URLSearchParams): string | null {
  const open = params.get("open");
  if (!open) return null;
  const base =
    params.get("player") ??
    (location.pathname.startsWith("/editor")
      ? "/niLang/We3D_ra.html"
      : "../we3d/Vlk/bin/web-js/We3D_ra.html");
  return `${base}${base.includes("?") ? "&" : "?"}OpenFile=${encodeURIComponent(open)}`;
}

export function EditorApp() {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const src = useMemo(() => sceneUrl(params), [params]);
  const [live, setLive] = useState(false);
  const [edit, setEdit] = useState(params.get("edit") === "1");
  const [panelOpen, setPanelOpen] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  // Relay: player events up to the embedding page (the FIN mixin), parent
  // {action,params} calls down to the player. {we3d:...} control messages
  // are consumed here and NOT relayed.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin) return;
      const frame = document.getElementById(WE3D_FRAME_ID) as HTMLIFrameElement | null;
      const player = frame?.contentWindow ?? null;
      const parent = window.parent !== window ? window.parent : null;
      if (player && e.source === player) {
        if (e.data?.cmd === "onstartup") setLive(true);
        parent?.postMessage(e.data, location.origin);
      } else if (parent && e.source === parent) {
        const d = e.data ?? {};
        if (d.we3d === SET_EDIT_MODE) setEdit(!!d.value);
        else if (d.action) player?.postMessage(d, location.origin);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Fullscreens the whole editor document (scene + panels). Inside the FIN
  // mixin this needs allow="fullscreen" on the embedding iframe. The request
  // can be denied (no user activation, missing iframe allow) — that must not
  // surface as an unhandled rejection.
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      document.documentElement.requestFullscreen().catch((err) => {
        console.warn("[editor] fullscreen request rejected:", err);
      });
    }
  }, []);

  if (!src) {
    return <div className="ed-empty">No scene. Open with ?open=&lt;vpk url&gt;.</div>;
  }

  return (
    <div className="ed-stage">
      <iframe id={WE3D_FRAME_ID} className="ed-scene" src={src} title="We3D scene" />
      {edit && (
        <div className="ed-toolbar">
          <button
            type="button"
            className={"ed-btn" + (panelOpen ? " is-active" : "")}
            onClick={() => setPanelOpen(!panelOpen)}
          >
            Entities
          </button>
          <button type="button" className="ed-btn" onClick={toggleFullscreen}>
            {fullscreen ? "Exit fullscreen" : "Fullscreen"}
          </button>
        </div>
      )}
      {edit && panelOpen && <EntityTreePanel live={live} />}
    </div>
  );
}
