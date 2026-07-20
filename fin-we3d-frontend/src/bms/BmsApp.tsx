import { useEffect, useState } from "react";

import { WE3D_FRAME_ID } from "../we3d/capi";
import { BootVeil } from "../ui/BootVeil";

const SCENE_URL = "/niLang/We3D_ra.html?vlk.airflow.gpu=1&OpenFile=/Siemens_138.vpk";

export function BmsApp() {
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
    <div className={live ? "bms is-live" : "bms"}>
      <iframe
        id={WE3D_FRAME_ID}
        className="bms-scene"
        src={SCENE_URL}
        title="We3D scene"
        allow="fullscreen"
      />
      <div className="bms-chrome" />
      {!live && <BootVeil slow={slow} kicker="Datacenter" title="BMS" />}
    </div>
  );
}
