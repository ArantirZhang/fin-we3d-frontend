import { useEffect, useState, useSyncExternalStore } from "react";

import { createLocalConfigStore } from "../dc/config-local";
import { countByStatus, equipStatus, isSourceDown } from "../dc/equip-status";
import { RACK_FIXTURE } from "../dc/fixture-racks";
import { buildModel, refsOf, type Equip, type Hall } from "../dc/model";
import { createMockSource } from "../dc/source-mock";
import { createSampleStore, type SampleStore } from "../dc/store";
import { useEntityStatusTint } from "../scene/useEntityStatusTint";
import { focusEntity, useSceneSelection } from "../scene/useSceneSelection";
import { BootVeil } from "../ui/BootVeil";
import { EquipDetail } from "../ui/EquipDetail";
import { EquipList } from "../ui/EquipList";
import { HallNav } from "../ui/HallNav";
import { Rollup } from "../ui/Rollup";
import { WE3D_FRAME_ID } from "../we3d/capi";

const SCENE_URL = "/niLang/We3D_ra.html?vlk.airflow.gpu=1&OpenFile=/Siemens_138.vpk";
const EMPTY: ReadonlyMap<string, never> = new Map<string, never>();
const EMPTY_SUBSCRIBE = () => () => {};
const REF_SEP = "\n";

export function BmsApp() {
  const [live, setLive] = useState(false);
  const [slow, setSlow] = useState(false);
  const [equips, setEquips] = useState<Equip[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [hall, setHall] = useState<string | null>(null);
  const [halls, setHalls] = useState<Hall[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [messagingError, setMessagingError] = useState<string | null>(null);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const frame = document.getElementById(WE3D_FRAME_ID) as HTMLIFrameElement | null;
      if (frame && e.source !== frame.contentWindow) return;
      try {
        if (e.data?.cmd === "onstartup") setLive(true);
      } catch (error) {
        console.error("[bms] scene message handling failed:", error);
        setMessagingError(error instanceof Error ? error.message : String(error));
      }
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
        const { equips, halls, diagnostics } = buildModel(config);
        for (const d of diagnostics) console.warn(`[bms] ${d.code}: ${d.message}`);
        setEquips(equips);
        setHalls(halls);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useSceneSelection({ equips, onSelect: setSelected });

  // `equips` is a fresh array identity every time config loads, even when
  // its contents haven't changed, so keying store creation on `equips`
  // itself would recreate the store (and restart the excursion schedule)
  // unnecessarily. Key on the actual ref list instead — order preserved,
  // not sorted, since the mock source ties its excursion to ref index and a
  // reordering is a real change, not a no-op.
  const refs = refsOf(equips);
  const refsKey = refs.join(REF_SEP);

  // Store creation is a side effect — it opens a subscription and starts a
  // setInterval — so it belongs in an effect, not useMemo. React is allowed
  // to invoke a memo factory and discard the result (StrictMode does this
  // deliberately to surface exactly this class of bug), and a discarded
  // store's interval would have no reference left to stop it. Creating and
  // stopping the store in the same effect keeps every store instance that
  // is ever created reachable by its own cleanup.
  const [store, setStore] = useState<SampleStore | null>(null);
  useEffect(() => {
    if (refs.length === 0) {
      setStore(null);
      return;
    }
    const s = createSampleStore(createMockSource({ seed: 1 }), refs);
    setStore(s);
    return () => s.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the
    // stable refsKey rather than the `refs`/`equips` array identities.
  }, [refsKey]);

  const samples = useSyncExternalStore(
    store ? store.subscribe : EMPTY_SUBSCRIBE,
    store ? store.getSnapshot : () => EMPTY,
  );

  useEntityStatusTint({ equips, samples, now, live });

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
      {/* `pointer-events: none` (scoped to !.is-live in bms.css) blocks mouse
          clicks during the pre-boot window, but a focused <button> still
          fires a real click on Enter/Space regardless of an ancestor's
          pointer-events, and pointer-events has no effect on tab order.
          `inert` removes the whole subtree from the tab order and blocks
          activation outright, so a keyboard user tabbing through the
          invisible pre-boot chrome can't trigger a selection whose CAPI
          write would silently no-op while React state still updates. */}
      <div className="bms-chrome" inert={!live}>
        {(isSourceDown(counts) || messagingError) && (
          <div className="bms-alerts">
            {isSourceDown(counts) && (
              <div className="srcdown" role="alert">
                Data source unavailable — all readings stale
              </div>
            )}
            {messagingError && (
              <div className="msgerr" role="alert">
                Scene messaging failed — selection from the 3D view is unavailable
              </div>
            )}
          </div>
        )}
        {/* `hall` and `selected` are deliberately independent pieces of
            state, not a mutually-exclusive pair. `hall` means "this storey
            is exploded" (a fact about FloorManager.floor); `selected` means
            "this equipment's drawer is open" (a fact about UI selection).
            Neither is a claim about where the camera points — the camera
            just follows whichever selection happened most recently, same as
            an operator would expect. Cross-clearing one from the other's
            handler used to make the hall nav lie: selecting a rack inside
            an exploded floor would flip the nav to "All" while the scene
            stayed split open, because nothing here resets FloorManager.floor
            to match. Do not reintroduce setHall(null)/setSelected(null)
            cross-clears — both can be true at once. */}
        <HallNav
          halls={halls}
          selected={hall}
          onSelect={(id) => {
            setHall(id);
          }}
        />
        <EquipList
          equips={equips}
          samples={samples}
          now={now}
          selected={selected}
          onSelect={(id) => {
            // The camera write is a side effect and must not live inside the
            // updater passed to setSelected — React may invoke (and discard)
            // that function more than once (StrictMode does this
            // deliberately), and updaters are required to be pure. Compute
            // the next selection first, then perform the camera write here
            // in the handler body, which React calls exactly once per click.
            const next = selected === id ? null : id;
            if (next) {
              const entity = equips.find((e) => e.equipId === id)?.entity;
              if (entity) {
                focusEntity(entity);
              }
            }
            setSelected(next);
          }}
        />
        {selected && equips.some((e) => e.equipId === selected) && (
          <EquipDetail
            equip={equips.find((e) => e.equipId === selected)!}
            samples={samples}
            now={now}
            onClose={() => setSelected(null)}
          />
        )}
        <Rollup counts={counts} />
      </div>
      <BootVeil slow={slow} kicker="Datacenter" title="BMS" />
    </div>
  );
}
