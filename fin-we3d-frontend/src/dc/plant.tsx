// The single live plant context every module reads from.
//
// One source, one store, one history, one alarm reducer — created once at the
// app root. Modules subscribe; none of them may create their own source. Two
// subscriptions would mean two independent excursion clocks and two different
// answers to "what is rack-01 doing right now", which is exactly the class of
// bug an operator cannot diagnose from the screen.
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { alarmCounts, acknowledge, dismiss, emptyAlarmStore, reduceConditions, shelve } from "./alarms";
import type { Alarm, AlarmStore, Condition } from "./alarms";
import { countByStatus, equipStatus, isSourceDown } from "./equip-status";
import { energyRollup, type EnergyRollup } from "./energy";
import { PLANT_FIXTURE } from "./fixture-plant";
import { createHistory, type History } from "./history";
import { buildModel, refsOf, type Diagnostic, type Equip, type Hall } from "./model";
import { createPlantSource } from "./source-plant";
import type { Status } from "./status";
import { createSampleStore, type SampleMap, type SampleStore } from "./store";

const EMPTY: SampleMap = new Map();
const EMPTY_SUBSCRIBE = () => () => {};

export type PlantContextValue = {
  equips: Equip[];
  halls: Hall[];
  diagnostics: Diagnostic[];
  samples: SampleMap;
  history: History;
  now: number;
  live: boolean;
  counts: Record<Status, number>;
  sourceDown: boolean;
  energy: EnergyRollup;
  alarms: Alarm[];
  alarmStore: AlarmStore;
  alarmTally: { active: number; acked: number; cleared: number; shelved: number };
  selected: string | null;
  setSelected: (equipId: string | null) => void;
  ackAlarm: (id: string) => void;
  shelveAlarm: (id: string, minutes: number) => void;
  dismissAlarm: (id: string) => void;
};

const PlantContext = createContext<PlantContextValue | null>(null);

//! Read the plant. Throws outside the provider rather than returning a
//! plausible empty plant — a module rendering "0 alarms" because it was
//! mounted in the wrong tree is worse than a crash an error boundary catches.
export function usePlant(): PlantContextValue {
  const ctx = useContext(PlantContext);
  if (!ctx) throw new Error("usePlant must be used inside <PlantProvider>");
  return ctx;
}

//! Who acknowledgements are attributed to. Wired to the signed-in user once
//! auth exists; until then it is a named constant rather than a string
//! literal scattered through the reducer calls.
const OPERATOR = "Chen Wei";

export function PlantProvider({ live, children }: { live: boolean; children: ReactNode }) {
  const [now, setNow] = useState(() => Date.now());
  const [selected, setSelected] = useState<string | null>(null);
  const [alarmStore, setAlarmStore] = useState<AlarmStore>(emptyAlarmStore);

  // Config is a checked-in fixture; buildModel is pure and cheap, so it needs
  // no effect and no loading state.
  const { equips, halls, diagnostics } = useMemo(() => buildModel(PLANT_FIXTURE), []);

  useEffect(() => {
    for (const d of diagnostics) console.warn(`[bms] ${d.code}: ${d.message}`);
  }, [diagnostics]);

  const refs = useMemo(() => refsOf(equips), [equips]);
  const refsKey = refs.join("\n");

  // History outlives the sample store deliberately: it is the record of what
  // happened, and recreating the source must not erase the operator's trend.
  const historyRef = useRef<History | null>(null);
  if (historyRef.current === null) historyRef.current = createHistory();
  const history = historyRef.current;

  // Store creation opens a subscription and starts an interval — a side
  // effect, so it belongs in an effect, not a memo. React may invoke and
  // discard a memo factory (StrictMode does this deliberately), and a
  // discarded store's interval would have nothing left to stop it.
  const [store, setStore] = useState<SampleStore | null>(null);
  useEffect(() => {
    if (refs.length === 0) {
      setStore(null);
      return;
    }
    const s = createSampleStore(createPlantSource({ seed: 1 }), refs);
    setStore(s);
    return () => s.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the
    // stable refsKey rather than the `refs` array identity.
  }, [refsKey]);

  const samples = useSyncExternalStore(
    store ? store.subscribe : EMPTY_SUBSCRIBE,
    store ? store.getSnapshot : () => EMPTY,
  );

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(clock);
  }, []);

  // Feed history from every sample tick.
  useEffect(() => {
    for (const [ref, sample] of samples) history.push(ref, sample);
  }, [samples, history]);

  const statuses = useMemo(
    () => equips.map((e) => ({ equip: e, st: equipStatus(e, samples, now) })),
    [equips, samples, now],
  );

  const counts = useMemo(
    () => countByStatus(statuses.map((s) => s.st.status)),
    [statuses],
  );

  // Fold this tick's warn/alarm conditions into the alarm store. The reducer
  // is pure and idempotent per tick; driving it from `now` rather than from
  // `samples` keeps it to one pass per second even when samples churn.
  useEffect(() => {
    const conditions: Condition[] = [];
    for (const { equip, st } of statuses) {
      for (const role of st.roles) {
        if (role.status === "warn" || role.status === "alarm") {
          conditions.push({
            equipId: equip.equipId,
            role: role.role,
            status: role.status,
            value: role.sample?.value ?? null,
          });
        }
      }
    }
    setAlarmStore((prev) => reduceConditions(prev, conditions, Date.now()).store);
    // Keyed on `now` so this runs once per second, not once per sample map
    // identity change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);

  const energy = useMemo(() => energyRollup(equips, samples), [equips, samples]);

  const alarms = useMemo(
    () => [...alarmStore.alarms.values()],
    [alarmStore],
  );

  const alarmTally = useMemo(() => alarmCounts(alarmStore, now), [alarmStore, now]);

  const value = useMemo<PlantContextValue>(
    () => ({
      equips,
      halls,
      diagnostics,
      samples,
      history,
      now,
      live,
      counts,
      sourceDown: isSourceDown(counts),
      energy,
      alarms,
      alarmStore,
      alarmTally,
      selected,
      setSelected,
      ackAlarm: (id) => setAlarmStore((s) => acknowledge(s, id, OPERATOR, Date.now())),
      shelveAlarm: (id, minutes) =>
        setAlarmStore((s) => shelve(s, id, Date.now() + minutes * 60_000)),
      dismissAlarm: (id) => setAlarmStore((s) => dismiss(s, id, OPERATOR, Date.now())),
    }),
    [
      equips, halls, diagnostics, samples, history, now, live, counts,
      energy, alarms, alarmStore, alarmTally, selected,
    ],
  );

  return <PlantContext.Provider value={value}>{children}</PlantContext.Provider>;
}
