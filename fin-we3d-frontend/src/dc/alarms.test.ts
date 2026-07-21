import { describe, expect, test } from "bun:test";

import {
  acknowledge,
  alarmCounts,
  dismiss,
  emptyAlarmStore,
  isOpen,
  isSuppressed,
  openAlarms,
  reduceConditions,
  shelve,
} from "./alarms";
import type { Alarm, AlarmStore, Condition } from "./alarms";
import type { PointRole } from "./contract";
import type { Status } from "./status";

const T0 = 1_000_000;

const cond = (
  equipId: string,
  status: Status,
  value: number | boolean | string | null = 33.4,
  role: PointRole = "inletTemp",
): Condition => ({ equipId, role, status, value });

const warn = (equipId = "rack-01", value = 29) => cond(equipId, "warn", value);
const alarm = (equipId = "rack-01", value = 33.4) => cond(equipId, "alarm", value);

// The store is keyed internally; tests only ever look at the alarms it holds.
const only = (store: AlarmStore): Alarm => {
  const all = [...store.alarms.values()];
  expect(all).toHaveLength(1);
  return all[0]!;
};

const find = (store: AlarmStore, equipId: string): Alarm => {
  const hit = [...store.alarms.values()].find((a) => a.equipId === equipId);
  expect(hit, `no alarm for ${equipId}`).toBeDefined();
  return hit!;
};

// Fold a sequence of ticks, one tick per element, 1 s apart from T0.
const run = (ticks: Condition[][], store: AlarmStore = emptyAlarmStore()): AlarmStore => {
  let s = store;
  ticks.forEach((conditions, i) => {
    s = reduceConditions(s, conditions, T0 + i * 1_000).store;
  });
  return s;
};

describe("reduceConditions — what raises an alarm", () => {
  test("a warn condition raises a warn alarm, active and unacknowledged", () => {
    const { store, events } = reduceConditions(emptyAlarmStore(), [warn()], T0);
    const a = only(store);
    expect(a.severity).toBe("warn");
    expect(a.state).toBe("active");
    expect(a.count).toBe(1);
    expect(a.raisedAt).toBe(T0);
    expect(events.map((e) => e.kind)).toEqual(["raised"]);
  });

  test("an alarm condition raises an alarm-severity alarm", () => {
    const a = only(reduceConditions(emptyAlarmStore(), [alarm()], T0).store);
    expect(a.severity).toBe("alarm");
    expect(a.state).toBe("active");
  });

  // A data fault is not a plant event. Routing stale/unknown into the console
  // buries real events under connectivity noise.
  test("ok, stale and unknown conditions raise nothing at all", () => {
    const { store, events } = reduceConditions(
      emptyAlarmStore(),
      [cond("rack-01", "ok", 22), cond("rack-02", "stale", null), cond("rack-03", "unknown", null)],
      T0,
    );
    expect(store.alarms.size).toBe(0);
    expect(events).toEqual([]);
  });

  test("no conditions at all on an empty store is a no-op, not a raise", () => {
    const { store, events } = reduceConditions(emptyAlarmStore(), [], T0);
    expect(store.alarms.size).toBe(0);
    expect(events).toEqual([]);
  });

  test("the breaching reading is frozen on the alarm, not left to follow the live value", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm("rack-01", 33.4)], T0).store;
    // The condition persists but the plant has drifted to a different number.
    s = reduceConditions(s, [alarm("rack-01", 35.9)], T0 + 1_000).store;
    expect(only(s).raisedValue).toBe(33.4);
  });

  test("the message names the band that was breached, at the role's precision", () => {
    expect(only(reduceConditions(emptyAlarmStore(), [alarm("rack-01", 33.4)], T0).store).message).toBe(
      "Inlet temp 33.4 °C breached alarm limit",
    );
    expect(only(reduceConditions(emptyAlarmStore(), [warn("rack-01", 29)], T0).store).message).toBe(
      "Inlet temp 29.0 °C breached recommended limit",
    );
  });

  test("one equip's two roles are two separate alarms, not one", () => {
    const { store } = reduceConditions(
      emptyAlarmStore(),
      [cond("crac-01", "alarm", 33.4, "inletTemp"), cond("crac-01", "warn", 190, "filterDp")],
      T0,
    );
    expect(store.alarms.size).toBe(2);
    expect(new Set([...store.alarms.values()].map((a) => a.id)).size).toBe(2);
  });

  test("ids are unique across raises", () => {
    const store = run([[alarm("rack-01")], [alarm("rack-01"), alarm("rack-02")]]);
    const ids = [...store.alarms.values()].map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the transient nobody acknowledged", () => {
  // The reason this module exists: a rack that crosses 32 °C and drops back
  // two seconds later leaves a healthy condition and an alarm an operator
  // must still see.
  test("a condition that appears then disappears unacknowledged ends cleared, not closed", () => {
    const a = only(run([[alarm()], []]));
    expect(a.state).toBe("cleared");
    expect(a.state).not.toBe("closed");
  });

  test("a cleared alarm is still open and still occupies a console row", () => {
    const store = run([[alarm()], []]);
    expect(isOpen(only(store))).toBe(true);
    expect(openAlarms(store, T0 + 10_000).map((a) => a.state)).toEqual(["cleared"]);
    expect(alarmCounts(store, T0 + 10_000).cleared).toBe(1);
  });

  test("clearing stamps clearedAt and leaves the alarm unacknowledged", () => {
    const a = only(run([[alarm()], []]));
    expect(a.clearedAt).toBe(T0 + 1_000);
    expect(a.ackedAt).toBeUndefined();
    expect(a.ackedBy).toBeUndefined();
  });

  test("a cleared alarm does not re-clear on every subsequent quiet tick", () => {
    const s1 = run([[alarm()], []]);
    const { events } = reduceConditions(s1, [], T0 + 2_000);
    expect(events).toEqual([]);
    expect(only(s1).clearedAt).toBe(T0 + 1_000);
  });

  test("clearing emits a cleared event carrying the updated alarm", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    const { events } = reduceConditions(s1, [], T0 + 1_000);
    expect(events).toHaveLength(1);
    expect(events[0]!.kind).toBe("cleared");
    expect(events[0]!.alarm.state).toBe("cleared");
  });
});

describe("acknowledge", () => {
  test("an acknowledged alarm whose condition then clears is closed and leaves the console", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = acknowledge(s, only(s).id, "operator", T0 + 500);
    expect(only(s).state).toBe("acked");
    s = reduceConditions(s, [], T0 + 1_000).store;
    const a = only(s);
    expect(a.state).toBe("closed");
    expect(isOpen(a)).toBe(false);
    expect(openAlarms(s, T0 + 1_000)).toEqual([]);
  });

  test("acknowledging an already-cleared alarm goes straight to closed", () => {
    const s1 = run([[alarm()], []]);
    expect(only(s1).state).toBe("cleared");
    const s2 = acknowledge(s1, only(s1).id, "operator", T0 + 2_000);
    expect(only(s2).state).toBe("closed");
    expect(isOpen(only(s2))).toBe(false);
  });

  test("acknowledging records who and when", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    const a = only(acknowledge(s1, only(s1).id, "operator", T0 + 500));
    expect(a.ackedBy).toBe("operator");
    expect(a.ackedAt).toBe(T0 + 500);
  });

  test("an acked alarm whose condition persists stays acked, and stays open", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = acknowledge(s, only(s).id, "operator", T0 + 500);
    s = reduceConditions(s, [alarm()], T0 + 1_000).store;
    expect(only(s).state).toBe("acked");
    expect(alarmCounts(s, T0 + 1_000).acked).toBe(1);
  });

  test("acknowledging an id that is not in the store leaves the store untouched", () => {
    const s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    expect(acknowledge(s, "alm-999", "operator", T0)).toBe(s);
  });
});

describe("recurrence — one row, not N", () => {
  test("a condition flapping four times is one alarm with count 4, never four rows", () => {
    const s = run([[alarm()], [], [alarm()], [], [alarm()], [], [alarm()]]);
    expect(s.alarms.size).toBe(1);
    expect(openAlarms(s, T0 + 10_000)).toHaveLength(1);
    expect(only(s).count).toBe(4);
  });

  test("a cleared alarm whose condition returns goes back to active and counts up", () => {
    const s1 = run([[alarm()], []]);
    const { store, events } = reduceConditions(s1, [alarm()], T0 + 2_000);
    const a = only(store);
    expect(a.state).toBe("active");
    expect(a.count).toBe(2);
    expect(a.clearedAt).toBeUndefined();
    expect(events.map((e) => e.kind)).toEqual(["recurred"]);
  });

  test("a recurrence keeps the original id and raise time — it is the same event", () => {
    const first = only(run([[alarm()]]));
    const again = only(run([[alarm()], [], [alarm()]]));
    expect(again.id).toBe(first.id);
    expect(again.raisedAt).toBe(T0);
  });

  test("a condition that simply persists does not inflate the count", () => {
    const s = run([[alarm()], [alarm()], [alarm()], [alarm()]]);
    expect(only(s).count).toBe(1);
  });

  test("a persisting condition emits no event after the initial raise", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    expect(reduceConditions(s1, [alarm()], T0 + 1_000).events).toEqual([]);
  });

  test("once closed, a returning condition raises a genuinely new alarm", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    const firstId = only(s).id;
    s = acknowledge(s, firstId, "operator", T0 + 500);
    s = reduceConditions(s, [], T0 + 1_000).store;
    expect(only(s).state).toBe("closed");

    const { store, events } = reduceConditions(s, [alarm()], T0 + 2_000);
    const a = only(store);
    expect(a.id).not.toBe(firstId);
    expect(a.count).toBe(1);
    expect(a.state).toBe("active");
    expect(a.raisedAt).toBe(T0 + 2_000);
    expect(events.map((e) => e.kind)).toEqual(["raised"]);
  });
});

describe("severity changes on an open alarm", () => {
  test("warn escalating to alarm updates severity and message in place, same row", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [warn("rack-01", 29)], T0).store;
    const id = only(s1).id;
    const { store, events } = reduceConditions(s1, [alarm("rack-01", 33.4)], T0 + 1_000);
    const a = only(store);
    expect(a.id).toBe(id);
    expect(a.severity).toBe("alarm");
    expect(a.message).toBe("Inlet temp 33.4 °C breached alarm limit");
    expect(a.raisedValue).toBe(33.4);
    expect(a.count).toBe(2);
    expect(events.map((e) => e.kind)).toEqual(["recurred"]);
  });

  // The worst thing it did is the thing worth showing.
  test("alarm de-escalating to warn does not downgrade an open alarm", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [alarm("rack-01", 33.4)], T0).store;
    const { store, events } = reduceConditions(s1, [warn("rack-01", 29)], T0 + 1_000);
    const a = only(store);
    expect(a.severity).toBe("alarm");
    expect(a.message).toBe("Inlet temp 33.4 °C breached alarm limit");
    expect(a.count).toBe(1);
    expect(events).toEqual([]);
  });

  test("an alarm de-escalating to warn does not escalate again on the next alarm tick", () => {
    const s = run([[alarm()], [warn()], [alarm()]]);
    expect(only(s).severity).toBe("alarm");
    expect(only(s).count).toBe(1);
  });

  test("a cleared alarm returning at a lower severity keeps the worse severity", () => {
    const s = run([[alarm("rack-01", 33.4)], [], [warn("rack-01", 29)]]);
    expect(only(s).severity).toBe("alarm");
  });

  test("a cleared alarm returning at a higher severity is escalated to alarm", () => {
    const s = run([[warn("rack-01", 29)], [], [alarm("rack-01", 33.4)]]);
    expect(only(s).severity).toBe("alarm");
  });

  // BUG (reported, not fixed): the `cleared` → re-raise branch in
  // reduceConditions copies `severity` up to "alarm" but never touches
  // `message` or `raisedValue`. The row therefore renders at alarm severity
  // while its own sentence claims a *recommended* limit breach, quoting the
  // stale warn-time reading (29.0 °C) instead of the 33.4 °C that re-raised
  // it. The equivalent escalation on a still-open alarm (see above) updates
  // both fields, so the two paths disagree about what an escalation means.
  test("a cleared alarm escalating on re-raise updates its message and value too", () => {
    const s = run([[warn("rack-01", 29)], [], [alarm("rack-01", 33.4)]]);
    const a = only(s);
    expect(a.severity).toBe("alarm");
    expect(a.message).toBe("Inlet temp 33.4 °C breached alarm limit");
    expect(a.raisedValue).toBe(33.4);
  });
});

describe("shelve", () => {
  test("shelving an active alarm suppresses it from the console without closing it", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    const s2 = shelve(s1, only(s1).id, T0 + 60_000);
    expect(only(s2).state).toBe("shelved");
    expect(isOpen(only(s2))).toBe(true);
    expect(openAlarms(s2, T0 + 1_000)).toEqual([]);
    expect(alarmCounts(s2, T0 + 1_000).shelved).toBe(1);
  });

  test("shelving is refused on a cleared alarm — nothing is happening to suppress", () => {
    const s1 = run([[alarm()], []]);
    const s2 = shelve(s1, only(s1).id, T0 + 60_000);
    expect(only(s2).state).toBe("cleared");
    expect(only(s2).shelvedUntil).toBeUndefined();
  });

  test("shelving is refused on a closed alarm", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = acknowledge(s, only(s).id, "operator", T0 + 500);
    s = reduceConditions(s, [], T0 + 1_000).store;
    expect(only(s).state).toBe("closed");
    const shelved = shelve(s, only(s).id, T0 + 60_000);
    expect(only(shelved).state).toBe("closed");
    expect(only(shelved).shelvedUntil).toBeUndefined();
  });

  test("a shelved alarm whose condition goes away clears rather than closes — shelving is not acking", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = shelve(s, only(s).id, T0 + 60_000);
    s = reduceConditions(s, [], T0 + 1_000).store;
    expect(only(s).state).toBe("cleared");
    expect(isOpen(only(s))).toBe(true);
  });

  test("shelving an id that is not in the store leaves the store untouched", () => {
    const s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    expect(shelve(s, "alm-999", T0 + 60_000)).toBe(s);
  });
});

describe("dismiss — legal only on cleared", () => {
  test("dismissing a cleared alarm closes it and records the operator", () => {
    const s1 = run([[alarm()], []]);
    const a = only(dismiss(s1, only(s1).id, "operator", T0 + 2_000));
    expect(a.state).toBe("closed");
    expect(a.ackedBy).toBe("operator");
    expect(a.ackedAt).toBe(T0 + 2_000);
  });

  test("dismissing an active alarm is refused — an active condition can only be acknowledged", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    const a = only(dismiss(s1, only(s1).id, "operator", T0 + 1_000));
    expect(a.state).toBe("active");
    expect(a.ackedBy).toBeUndefined();
  });

  test("dismissing an acked alarm is refused", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = acknowledge(s, only(s).id, "operator", T0 + 500);
    expect(only(dismiss(s, only(s).id, "someone-else", T0 + 1_000)).state).toBe("acked");
  });

  test("dismissing a shelved alarm is refused", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = shelve(s, only(s).id, T0 + 60_000);
    expect(only(dismiss(s, only(s).id, "operator", T0 + 1_000)).state).toBe("shelved");
  });
});

describe("isSuppressed — a function of now, not of state alone", () => {
  const shelved = (): Alarm => {
    const s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    return only(shelve(s, only(s).id, T0 + 60_000));
  };

  test("suppressed inside the window", () => {
    expect(isSuppressed(shelved(), T0 + 59_999)).toBe(true);
  });

  test("no longer suppressed at the instant the window expires", () => {
    expect(isSuppressed(shelved(), T0 + 60_000)).toBe(false);
  });

  test("no longer suppressed after the window, with no state write of any kind", () => {
    const a = shelved();
    expect(isSuppressed(a, T0 + 90_000)).toBe(false);
    expect(a.state).toBe("shelved");
    expect(a.shelvedUntil).toBe(T0 + 60_000);
  });

  test("an expired shelved alarm re-surfaces in the console on the next render", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = shelve(s, only(s).id, T0 + 60_000);
    expect(openAlarms(s, T0 + 30_000)).toEqual([]);
    expect(openAlarms(s, T0 + 60_000)).toHaveLength(1);
  });

  test("an alarm that was never shelved is never suppressed", () => {
    const a = only(reduceConditions(emptyAlarmStore(), [alarm()], T0).store);
    expect(isSuppressed(a, T0)).toBe(false);
    expect(isSuppressed(a, T0 + 10_000_000)).toBe(false);
  });
});

describe("purity — the input store is never mutated", () => {
  test("reduceConditions leaves the store it was given untouched", () => {
    const before = run([[alarm("rack-01")], [warn("rack-02", 29)]]);
    const keys = [...before.alarms.keys()];
    const values = [...before.alarms.values()].map((a) => ({ ...a }));
    const seq = before.seq;

    // A tick that raises, clears and recurs all at once.
    reduceConditions(before, [alarm("rack-03")], T0 + 2_000);

    expect([...before.alarms.keys()]).toEqual(keys);
    expect([...before.alarms.values()]).toEqual(values);
    expect(before.seq).toBe(seq);
  });

  test("reduceConditions returns a new store and a new map, not the one it was handed", () => {
    const before = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    const after = reduceConditions(before, [alarm()], T0 + 1_000).store;
    expect(after).not.toBe(before);
    expect(after.alarms).not.toBe(before.alarms);
  });

  test("acknowledge, shelve and dismiss all leave their input store untouched", () => {
    const base = run([[alarm("rack-01")], []]);
    const snapshot = [...base.alarms.values()].map((a) => ({ ...a }));
    const id = only(base).id;

    acknowledge(base, id, "operator", T0 + 5_000);
    shelve(base, id, T0 + 60_000);
    dismiss(base, id, "operator", T0 + 5_000);

    expect([...base.alarms.values()]).toEqual(snapshot);
  });

  test("the events list carries the post-tick alarm, not a reference the next tick will edit", () => {
    const s1 = reduceConditions(emptyAlarmStore(), [warn("rack-01", 29)], T0);
    const raised = s1.events[0]!.alarm;
    reduceConditions(s1.store, [alarm("rack-01", 33.4)], T0 + 1_000);
    expect(raised.severity).toBe("warn");
  });
});

describe("openAlarms — worst first, then whoever nobody has taken responsibility for", () => {
  // rack-01 alarm/unacked, rack-02 alarm/acked, rack-03 warn/unacked,
  // rack-04 warn/acked — deliberately raised in an order that does not match
  // the expected output.
  const console4 = (): AlarmStore => {
    let s = reduceConditions(
      emptyAlarmStore(),
      [warn("rack-04", 29), warn("rack-03", 29), alarm("rack-02"), alarm("rack-01")],
      T0,
    ).store;
    s = acknowledge(s, find(s, "rack-02").id, "operator", T0 + 100);
    s = acknowledge(s, find(s, "rack-04").id, "operator", T0 + 100);
    return s;
  };

  test("severity ranks first", () => {
    const order = openAlarms(console4(), T0 + 1_000).map((a) => a.severity);
    expect(order).toEqual(["alarm", "alarm", "warn", "warn"]);
  });

  test("unacknowledged outranks acknowledged at equal severity", () => {
    const order = openAlarms(console4(), T0 + 1_000).map((a) => a.equipId);
    expect(order).toEqual(["rack-01", "rack-02", "rack-03", "rack-04"]);
  });

  test("a cleared alarm counts as unacknowledged and outranks an acked one of equal severity", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm("rack-01"), alarm("rack-02")], T0).store;
    s = acknowledge(s, find(s, "rack-02").id, "operator", T0 + 100);
    s = reduceConditions(s, [alarm("rack-02")], T0 + 1_000).store; // rack-01's condition goes away
    expect(find(s, "rack-01").state).toBe("cleared");
    expect(openAlarms(s, T0 + 1_000).map((a) => a.equipId)).toEqual(["rack-01", "rack-02"]);
  });

  test("newest first among alarms of equal rank", () => {
    const s = run([[alarm("rack-01")], [alarm("rack-01"), alarm("rack-02")]]);
    expect(openAlarms(s, T0 + 5_000).map((a) => a.equipId)).toEqual(["rack-02", "rack-01"]);
  });

  test("closed alarms are gone and suppressed alarms are hidden, but both stay in the store", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm("rack-01"), alarm("rack-02")], T0).store;
    s = acknowledge(s, find(s, "rack-01").id, "operator", T0 + 100);
    s = reduceConditions(s, [alarm("rack-02")], T0 + 1_000).store; // rack-01 closes
    s = shelve(s, find(s, "rack-02").id, T0 + 60_000);
    expect(openAlarms(s, T0 + 2_000)).toEqual([]);
    expect(s.alarms.size).toBe(2);
  });

  test("an empty store has an empty console", () => {
    expect(openAlarms(emptyAlarmStore(), T0)).toEqual([]);
  });
});

describe("alarmCounts", () => {
  test("counts each open state separately and ignores closed alarms entirely", () => {
    let s = reduceConditions(
      emptyAlarmStore(),
      [alarm("rack-01"), alarm("rack-02"), alarm("rack-03"), alarm("rack-04"), alarm("rack-05")],
      T0,
    ).store;
    s = acknowledge(s, find(s, "rack-02").id, "operator", T0 + 100); // stays acked
    s = acknowledge(s, find(s, "rack-04").id, "operator", T0 + 100); // will close
    s = shelve(s, find(s, "rack-05").id, T0 + 60_000);
    // rack-03 and rack-04 lose their conditions.
    s = reduceConditions(s, [alarm("rack-01"), alarm("rack-02"), alarm("rack-05")], T0 + 1_000).store;

    expect(alarmCounts(s, T0 + 1_000)).toEqual({ active: 1, acked: 1, cleared: 1, shelved: 1 });
    expect(find(s, "rack-04").state).toBe("closed");
  });

  test("an empty store counts zero of everything", () => {
    expect(alarmCounts(emptyAlarmStore(), T0)).toEqual({
      active: 0,
      acked: 0,
      cleared: 0,
      shelved: 0,
    });
  });

  // BUG (reported, not fixed): once a shelved alarm's window expires it is no
  // longer suppressed, so `openAlarms` correctly re-surfaces it — but
  // `alarmCounts` tests `isSuppressed` first and then matches on the literal
  // states "active"/"acked"/"cleared". The alarm's state is still the literal
  // "shelved", so it falls through every branch and is counted nowhere. The
  // spine's micro-bar therefore shows 0 alarms above a console holding a row.
  // Per the module's own contract an expired shelve is "treated as active
  // again", so it belongs in `active`.
  test("an expired shelved alarm counts as active again, matching the console", () => {
    let s = reduceConditions(emptyAlarmStore(), [alarm()], T0).store;
    s = shelve(s, only(s).id, T0 + 60_000);

    expect(alarmCounts(s, T0 + 30_000)).toEqual({ active: 0, acked: 0, cleared: 0, shelved: 1 });

    const after = alarmCounts(s, T0 + 90_000);
    expect(openAlarms(s, T0 + 90_000)).toHaveLength(1);
    expect(after.active + after.acked + after.cleared + after.shelved).toBe(1);
    expect(after).toEqual({ active: 1, acked: 0, cleared: 0, shelved: 0 });
  });
});
