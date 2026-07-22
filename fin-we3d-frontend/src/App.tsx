import { useEffect, useState } from "react";

import { EntityTreePanel } from "./we3d/EntityTreePanel";
import { FloorPanel } from "./FloorPanel";
import { BootVeil } from "./ui/BootVeil";
import { appBase } from "./we3d/appBase";
import { WE3D_FRAME_ID } from "./we3d/capi";

const SCENE_URL = "/niLang/We3D_ra.html?vlk.airflow.gpu=1&OpenFile=/Siemens_138.vpk";

export function App() {
  // Under a westack mount (/apps/<slug>/) this page CANNOT work: the engine
  // runs in an iframe on a root-absolute URL no rewrite can reach — the
  // documented prefix-safety limit (see we3d/appBase.ts). The mounted product
  // is the BMS shell, so bounce there instead of rendering a dead stage.
  // Standalone is untouched: appBase() is "" at the app's own origin. Sits
  // above every hook so the render path is unconditionally hook-free when it
  // fires (it navigates away immediately).
  const base = appBase();
  if (base !== "") {
    window.location.replace(`${base}/bms`);
    return null;
  }

  const [live, setLive] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.cmd === "onstartup") setLive(true);
    };
    window.addEventListener("message", onMessage);
    const slowTimer = setTimeout(() => setSlow(true), 30_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(slowTimer);
    };
  }, []);

  return (
    <div className={live ? "stage is-live" : "stage"}>
      <iframe
        id={WE3D_FRAME_ID}
        className="scene"
        src={SCENE_URL}
        title="We3D scene"
        allow="fullscreen"
      />

      <div className="hud" aria-hidden="true">
        <header className="hud-brand">
          <h1>Siemens</h1>
          <p>Interactive Experience</p>
        </header>
        <div className="hud-status">
          <span className="hud-dot" />
          <span>Scene live</span>
        </div>
        <div className="hud-hint">Drag to orbit&ensp;·&ensp;Scroll to zoom</div>
      </div>

      <FloorPanel live={live} />
      <EntityTreePanel live={live} />

      <BootVeil slow={slow} kicker="Interactive Experience" title="Siemens" />
    </div>
  );
}
