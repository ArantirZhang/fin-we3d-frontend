import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { createLocalConfigStore } from "../dc/config-local";
import { countByStatus, equipStatus, isSourceDown } from "../dc/equip-status";
import { RACK_FIXTURE } from "../dc/fixture-racks";
import { buildModel, refsOf, type Equip } from "../dc/model";
import { createMockSource } from "../dc/source-mock";
import { createSampleStore } from "../dc/store";
import { BootVeil } from "../ui/BootVeil";
import { EquipList } from "../ui/EquipList";
import { Rollup } from "../ui/Rollup";
import { WE3D_FRAME_ID } from "../we3d/capi";

const SCENE_URL = "/niLang/We3D_ra.html?vlk.airflow.gpu=1&OpenFile=/Siemens_138.vpk";
const EMPTY: ReadonlyMap<string, never> = new Map<string, never>();

export function BmsApp() {
  const [live, setLive] = useState(false);
  const [slow, setSlow] = useState(false);
  const [equips, setEquips] = useState<Equip[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.cmd === "onstartup") setLive(true);
    };
    window.addEventListener("message", onMessage);
    const slowTimer = setTimeout(() => setSlow(true), 30_000);
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(slowTimer);
      clearInterval(clock);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    createLocalConfigStore(RACK_FIXTURE)
      .load()
      .then((config) => {
        if (cancelled) return;
        const { equips, diagnostics } = buildModel(config);
        for (const d of diagnostics) console.warn(`[bms] ${d.code}: ${d.message}`);
        setEquips(equips);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const store = useMemo(
    () => (equips.length ? createSampleStore(createMockSource({ seed: 1 }), refsOf(equips)) : null),
    [equips],
  );
  useEffect(() => () => store?.stop(), [store]);

  const samples = useSyncExternalStore(
    store ? store.subscribe : () => () => {},
    store ? store.getSnapshot : () => EMPTY,
  );

  const counts = countByStatus(equips.map((e) => equipStatus(e, samples, now).status));

  return (
    <div className={live ? "bms is-live" : "bms"}>
      <iframe
        id={WE3D_FRAME_ID}
        className="bms-scene"
        src={SCENE_URL}
        title="We3D scene"
        allow="fullscreen"
      />
      <div className="bms-chrome">
        {isSourceDown(counts) && (
          <div className="srcdown" role="alert">
            Data source unavailable — all readings stale
          </div>
        )}
        <EquipList
          equips={equips}
          samples={samples}
          now={now}
          selected={selected}
          onSelect={(id) => setSelected((cur) => (cur === id ? null : id))}
        />
        <Rollup counts={counts} />
      </div>
      {!live && <BootVeil slow={slow} kicker="Datacenter" title="BMS" />}
    </div>
  );
}
