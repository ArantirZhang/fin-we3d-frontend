// The application shell: spine, persistent scene layer, module outlet.
import { useEffect, useMemo, useState } from "react";

import { PlantProvider, usePlant } from "../dc/plant";
import { onWe3dReady } from "../we3d/player";
import { MODULES } from "./modules";
import { SceneLayer } from "./SceneLayer";
import { SceneSlotProvider, useSlotRect } from "./sceneSlot";
import { Spine } from "./Spine";
import { useRoute } from "./useRoute";

export function AppShell() {
  const [live, setLive] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    // The player runs in this document now, so "first frame rendered" is a
    // direct callback rather than an `onstartup` postMessage from an iframe.
    // `onWe3dReady` fires immediately if the engine is already up, so this
    // cannot miss the signal by subscribing late.
    const off = onWe3dReady(() => setLive(true));
    const slowTimer = setTimeout(() => setSlow(true), 30_000);
    return () => {
      off();
      clearTimeout(slowTimer);
    };
  }, []);

  return (
    <PlantProvider live={live}>
      <ShellBody live={live} slow={slow} />
    </PlantProvider>
  );
}

function ShellBody({ live, slow }: { live: boolean; slow: boolean }) {
  const [route, navigate] = useRoute("dashboard");
  const plant = usePlant();
  const [slotRect, setSlotRect] = useSlotRect();

  const active = useMemo(
    () => MODULES.find((m) => m.id === route) ?? MODULES[0]!,
    [route],
  );

  // Total-load trend for the spine sparkline. Derived from the energy
  // rollup's own history rather than any single point, so it reflects the
  // whole plant.
  const [loadTrend, setLoadTrend] = useState<{ t: number; v: number }[]>([]);
  useEffect(() => {
    setLoadTrend((prev) => {
      const next = [...prev, { t: plant.now, v: plant.energy.totalKw }];
      return next.length > 60 ? next.slice(next.length - 60) : next;
    });
  }, [plant.now, plant.energy.totalKw]);

  const Active = active.Component;

  return (
    <div className="app">
      <Spine
        modules={MODULES}
        active={active.id}
        onNavigate={navigate}
        alarmCount={plant.alarmTally.active}
        warnCount={plant.alarmTally.cleared}
        pue={plant.energy.pue}
        totalKw={plant.energy.totalKw}
        loadTrend={loadTrend}
        statusMix={{
          ok: plant.counts.ok,
          warn: plant.counts.warn,
          alarm: plant.counts.alarm,
        }}
      />

      <div className="outlet">
        <SceneLayer shown={active.spatial} live={live} slow={slow} rect={slotRect} />
        {/* Keyed on the module id so each module gets a fresh mount — that is
            what re-runs the staggered entrance. The scene layer above is
            deliberately NOT keyed and NOT conditional; it must survive every
            navigation. A module may claim a region for the scene via
            `useSceneSlot`; without one the scene fills the outlet. */}
        <SceneSlotProvider onRect={setSlotRect}>
          <Active key={active.id} />
        </SceneSlotProvider>
      </div>

      {/* No full-screen boot veil. Scene loading is reported inside the scene
          layer's own area (see SceneLayer), so no module is ever blocked by
          it — which is the entire reason the scene layer is persistent rather
          than per-module. `BootVeil` remains in use by the event page at `/`. */}
    </div>
  );
}
