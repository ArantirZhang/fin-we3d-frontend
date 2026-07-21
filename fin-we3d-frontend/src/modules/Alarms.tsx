// Alarms — the console an operator lives in during an incident.
//
// The screen answers three questions in this order: what is unacknowledged,
// what has someone already taken responsibility for, and what cleared before
// anybody looked. The third is the one most alarm lists get wrong. A `cleared`
// alarm is a transient nobody saw — a rack that crossed 32 °C and dropped back
// two seconds later — and hiding it is how a flapping condition becomes an
// unexplained outage next week. It is a first-class row here, with its own
// filter and its own word.
//
// Two axes carry meaning in every row, and they are deliberately separate:
// the leading glyph is SEVERITY (how bad the condition was), the state pill is
// ATTENTION (does this still need a human). An acked alarm is still severity
// `alarm`; it just is not waiting on anyone.
import { useMemo, useState } from "react";

import type { Alarm } from "../dc/alarms";
import { isOpen, isSuppressed, openAlarms } from "../dc/alarms";
import { ROLE_META, formatReading } from "../dc/contract";
import { usePlant } from "../dc/plant";
import type { Status } from "../dc/status";
import { StackedBar } from "../ui/charts";
import { Chip, Empty, Module, Panel, StatusPill, age, clockTime } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

// ---------------------------------------------------------------------------
// Buckets
// ---------------------------------------------------------------------------

//! The console's view of an alarm's state. Shelving is a function of the
//! clock, not of the state field alone — once the window passes the alarm is
//! live again and belongs back in the operator's face. `isSuppressed` is the
//! domain's encoding of that, so it is asked first.
type Bucket = "active" | "acked" | "cleared" | "shelved";

const BUCKETS: readonly Bucket[] = ["active", "cleared", "acked", "shelved"];

function bucketOf(a: Alarm, now: number): Bucket {
  if (isSuppressed(a, now)) return "shelved";
  if (a.state === "acked") return "acked";
  if (a.state === "cleared") return "cleared";
  // `active`, plus a `shelved` record whose window has already expired — the
  // domain re-surfaces those without a state write, and so does this console.
  return "active";
}

// Counts here are derived from `bucketOf` rather than from the domain's
// alarmCounts(): that helper is built for the spine's micro-bar and drops a
// shelved alarm whose window has expired into no bucket at all. On this screen
// such an alarm is a visible row, so a count that could not explain it would
// be a second source of truth. One function decides the bucket; the chips, the
// mix bar and the table all read it.
function tally(alarms: Alarm[], now: number): Record<Bucket, number> {
  const c: Record<Bucket, number> = { active: 0, acked: 0, cleared: 0, shelved: 0 };
  for (const a of alarms) c[bucketOf(a, now)] += 1;
  return c;
}

//! `status` here drives the SUMMARY STRIP and the mix bar only — the places
//! where the bucket itself is the subject and no severity glyph sits beside
//! it. It is the attention axis: active needs someone now, cleared needs a
//! look, acked has an owner, shelved was silenced on purpose.
//!
//! It deliberately does NOT drive the per-row state pill. In a table row the
//! severity glyph is already present, and colouring the state pill on a
//! different axis put two status colours in one row meaning two different
//! things — a warn-severity alarm rendered an amber ◆ next to an alarm-red
//! ▲ ACTIVE pill. Red must mean one thing in this product. Rows therefore
//! carry state as neutral text (`pill-unknown`, which is uncoloured), and
//! colour belongs to severity alone. `colour` is a plant-state token used
//! for a plant-state mix — never a series colour.
const BUCKET_META: Record<Bucket, { label: string; status: Status; colour: string; note: string }> = {
  active: {
    label: "Active",
    status: "alarm",
    colour: "var(--st-alarm)",
    note: "Condition present, nobody has looked.",
  },
  cleared: {
    label: "Cleared unseen",
    status: "warn",
    colour: "var(--st-warn)",
    note: "Condition gone but never acknowledged — the transient nobody saw.",
  },
  acked: {
    label: "Acknowledged",
    status: "ok",
    colour: "var(--st-ok)",
    note: "An operator owns it; the condition is still present.",
  },
  shelved: {
    label: "Shelved",
    status: "stale",
    colour: "var(--st-stale)",
    note: "Suppressed on purpose until its window expires.",
  },
};

const ATTENTION_RANK: Record<Bucket, number> = { active: 0, cleared: 1, acked: 2, shelved: 3 };

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

type SortKey = "priority" | "equip" | "role" | "count" | "age" | "state";
type Dir = "asc" | "desc";

// First click on a header gives the order that is actually useful for that
// column: worst-first for priority, most recurrences first, newest first.
const NATURAL_DIR: Record<SortKey, Dir> = {
  priority: "asc",
  equip: "asc",
  role: "asc",
  count: "desc",
  age: "desc",
  state: "asc",
};

function SortHeader({
  label,
  sortKey,
  active,
  dir,
  onSort,
  title,
}: {
  label: string;
  sortKey: SortKey;
  active: boolean;
  dir: Dir;
  onSort: (k: SortKey) => void;
  title?: string;
}) {
  return (
    <button type="button" className="tbl-sort" onClick={() => onSort(sortKey)} title={title}>
      {label}
      {active && (
        <span className="tbl-sort-arrow" aria-hidden="true">
          {dir === "asc" ? "▲" : "▼"}
        </span>
      )}
    </button>
  );
}

function ariaSort(active: boolean, dir: Dir): "ascending" | "descending" | "none" {
  return active ? (dir === "asc" ? "ascending" : "descending") : "none";
}

// ---------------------------------------------------------------------------

type StateFilter = Bucket | "all";
type SevFilter = "alarm" | "warn" | "all";

const SHELVE_MINUTES = [15, 60, 240] as const;

export function AlarmsModule() {
  const plant = usePlant();
  const { now } = plant;

  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [sevFilter, setSevFilter] = useState<SevFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("priority");
  const [dir, setDir] = useState<Dir>("asc");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Every alarm still occupying a row. `closed` is the only state that leaves.
  const open = useMemo(() => plant.alarms.filter(isOpen), [plant.alarms]);

  // The unfiltered picture, for the header strip — a summary that moved when
  // you changed a filter would not be a summary.
  const mix = useMemo(() => tally(open, now), [open, now]);

  // Faceted counts: each axis counts what would remain if you clicked it,
  // holding the other axis where it is.
  const stateCounts = useMemo(
    () => tally(sevFilter === "all" ? open : open.filter((a) => a.severity === sevFilter), now),
    [open, sevFilter, now],
  );
  const stateCountAll = stateCounts.active + stateCounts.cleared + stateCounts.acked + stateCounts.shelved;

  const sevCounts = useMemo(() => {
    const pool = stateFilter === "all" ? open : open.filter((a) => bucketOf(a, now) === stateFilter);
    let alarm = 0;
    for (const a of pool) if (a.severity === "alarm") alarm += 1;
    return { alarm, warn: pool.length - alarm, all: pool.length };
  }, [open, stateFilter, now]);

  // Worst-first ordering, borrowed from the domain rather than re-derived:
  // openAlarms() already ranks severity then unacknowledged then recency, and
  // a second implementation of that rule would eventually disagree with it.
  // Suppressed alarms are absent from that list and so sink to the bottom,
  // which is exactly what shelving asked for.
  const priority = useMemo(() => {
    const order = new Map<string, number>();
    openAlarms(plant.alarmStore, now).forEach((a, i) => order.set(a.id, i));
    return order;
  }, [plant.alarmStore, now]);

  const rank = (a: Alarm) => priority.get(a.id) ?? 100_000;

  const rows = useMemo(() => {
    const list = open.filter(
      (a) =>
        (stateFilter === "all" || bucketOf(a, now) === stateFilter) &&
        (sevFilter === "all" || a.severity === sevFilter),
    );
    const mul = dir === "asc" ? 1 : -1;
    const cmp = (a: Alarm, b: Alarm): number => {
      switch (sortKey) {
        case "priority":
          return rank(a) - rank(b);
        case "equip":
          return a.equipId.localeCompare(b.equipId);
        case "role":
          return ROLE_META[a.role].label.localeCompare(ROLE_META[b.role].label);
        case "count":
          return a.count - b.count;
        case "age":
          return a.raisedAt - b.raisedAt;
        case "state":
          return ATTENTION_RANK[bucketOf(a, now)] - ATTENTION_RANK[bucketOf(b, now)];
      }
    };
    // Priority is the tie-break everywhere, so equal keys never shuffle
    // between ticks — a row that moves under the cursor mid-incident is a
    // misclick waiting to happen.
    return list.sort((a, b) => mul * cmp(a, b) || rank(a) - rank(b));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `rank` closes
    // over `priority`, which is in the dep list.
  }, [open, stateFilter, sevFilter, sortKey, dir, priority, now]);

  const onSort = (k: SortKey) => {
    if (k === sortKey) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setDir(NATURAL_DIR[k]);
    }
  };

  const clearFilters = () => {
    setStateFilter("all");
    setSevFilter("all");
  };

  // Looked up across every alarm, not just the visible rows: dismissing an
  // alarm closes it and drops it from the console, and the panel must not
  // vanish out from under the operator who just acted on it.
  const sel = useMemo(
    () => (selectedId === null ? null : (plant.alarms.find((a) => a.id === selectedId) ?? null)),
    [plant.alarms, selectedId],
  );

  const selBucket = sel ? bucketOf(sel, now) : null;
  const selVisible = sel !== null && rows.some((r) => r.id === sel.id);

  // Domain legality, mirrored exactly. A button that would be a no-op is
  // disabled and says why, rather than accepting the click and doing nothing.
  const canAck = sel !== null && sel.state !== "acked" && sel.state !== "closed";
  const canShelve = sel !== null && sel.state !== "cleared" && sel.state !== "closed";
  const canDismiss = sel !== null && sel.state === "cleared";

  const timeline = useMemo(() => {
    if (!sel) return [];
    const out: { key: string; when: number | null; text: string }[] = [
      {
        key: "raised",
        when: sel.raisedAt,
        text: `Raised — ${ROLE_META[sel.role].label} at ${formatReading(sel.role, sel.raisedValue)}`,
      },
    ];
    if (sel.count > 1) {
      out.push({
        key: "recur",
        when: null,
        text: `Re-raised — ${sel.count} occurrences in total. The record keeps a count, not the individual times, so there is no timestamp for these.`,
      });
    }
    if (sel.shelvedUntil !== undefined) {
      out.push({
        key: "shelved",
        when: null,
        text:
          now >= sel.shelvedUntil
            ? `Shelved until ${clockTime(sel.shelvedUntil)} — window expired, the alarm is live again`
            : `Shelved until ${clockTime(sel.shelvedUntil)}`,
      });
    }
    if (sel.clearedAt !== undefined) {
      out.push({ key: "cleared", when: sel.clearedAt, text: "Condition cleared" });
    }
    if (sel.ackedAt !== undefined) {
      out.push({
        key: "acked",
        when: sel.ackedAt,
        text:
          sel.state === "closed"
            ? `Closed by ${sel.ackedBy ?? "an unnamed operator"}`
            : `Acknowledged by ${sel.ackedBy ?? "an unnamed operator"}`,
      });
    }
    return out.sort((a, b) => (a.when ?? Number.MAX_SAFE_INTEGER) - (b.when ?? Number.MAX_SAFE_INTEGER));
  }, [sel, now]);

  return (
    <Module
      title="Alarms"
      note={
        <>
          <span className="num">{open.length}</span> open · <span className="num">{clockTime(now)}</span>
        </>
      }
    >
      <div className="stack stagger" style={{ gap: "var(--s-4)" }}>
        {/* ---- summary strip: the whole console in one line ---- */}
        <Panel label="Alarm mix — all open">
          <div className="stack" style={{ gap: "var(--s-3)" }}>
            <div className="row" style={{ gap: "var(--s-5)", flexWrap: "wrap" }}>
              {BUCKETS.map((b) => (
                <span key={b} className="row" style={{ gap: "var(--s-2)" }} title={BUCKET_META[b].note}>
                  <StatusGlyph status={BUCKET_META[b].status} />
                  <span className="cap-2">{BUCKET_META[b].label}</span>
                  <span className="num" style={{ fontSize: "var(--t-mid)", color: "var(--ink-1)" }}>
                    {mix[b]}
                  </span>
                </span>
              ))}
              <span className="spacer" />
              <span className="row" style={{ gap: "var(--s-2)" }}>
                <StatusGlyph status="alarm" />
                <span className="cap-2">Alarm</span>
                <span className="num" style={{ fontSize: "var(--t-mid)", color: "var(--ink-1)" }}>
                  {open.filter((a) => a.severity === "alarm").length}
                </span>
                <StatusGlyph status="warn" />
                <span className="cap-2">Warn</span>
                <span className="num" style={{ fontSize: "var(--t-mid)", color: "var(--ink-1)" }}>
                  {open.filter((a) => a.severity === "warn").length}
                </span>
              </span>
            </div>
            {/* Segment colour is never the only carrier — the labelled counts
                directly above are the legend for this bar. */}
            <StackedBar
              segments={BUCKETS.map((b) => ({
                id: b,
                label: BUCKET_META[b].label,
                value: mix[b],
                color: BUCKET_META[b].colour,
              }))}
              height={8}
            />
          </div>
        </Panel>

        {plant.sourceDown && (
          <div className="banner" role="alert">
            <StatusGlyph status="alarm" />
            Data source unavailable — no condition on this console is being re-evaluated. Ages keep
            running, but nothing here can clear until the source returns.
          </div>
        )}

        {/* ---- filters ---- */}
        <div className="bar">
          <span className="cap">State</span>
          <Chip active={stateFilter === "active"} onClick={() => setStateFilter("active")} count={stateCounts.active}>
            Active
          </Chip>
          <Chip active={stateFilter === "acked"} onClick={() => setStateFilter("acked")} count={stateCounts.acked}>
            Acknowledged
          </Chip>
          <Chip active={stateFilter === "cleared"} onClick={() => setStateFilter("cleared")} count={stateCounts.cleared}>
            Cleared unseen
          </Chip>
          <Chip active={stateFilter === "shelved"} onClick={() => setStateFilter("shelved")} count={stateCounts.shelved}>
            Shelved
          </Chip>
          <Chip active={stateFilter === "all"} onClick={() => setStateFilter("all")} count={stateCountAll}>
            All
          </Chip>

          <span className="spacer" />

          <span className="cap">Severity</span>
          <Chip active={sevFilter === "alarm"} onClick={() => setSevFilter("alarm")} count={sevCounts.alarm}>
            Alarm
          </Chip>
          <Chip active={sevFilter === "warn"} onClick={() => setSevFilter("warn")} count={sevCounts.warn}>
            Warn
          </Chip>
          <Chip active={sevFilter === "all"} onClick={() => setSevFilter("all")} count={sevCounts.all}>
            All
          </Chip>
        </div>

        {/* ---- console + detail ---- */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: sel ? "minmax(0, 1fr) minmax(300px, 380px)" : "minmax(0, 1fr)",
            gap: "var(--s-3)",
            alignItems: "start",
          }}
        >
          <Panel
            label="Console"
            actions={
              <span className="num" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                {rows.length} shown
              </span>
            }
            flush
          >
            {rows.length === 0 ? (
              open.length === 0 ? (
                // Good news. Nothing to do, nothing hidden.
                <Empty>
                  No alarms are open. Nothing has breached a limit since this console started, and
                  nothing cleared unseen.
                </Empty>
              ) : (
                // Not good news — a filter problem. Say so, and offer the way out.
                <Empty>
                  No alarms match this filter.
                  <br />
                  <span className="num">{open.length}</span> open alarm{open.length === 1 ? " is" : "s are"} hidden by
                  it.
                  <br />
                  <span className="row" style={{ justifyContent: "center", marginTop: "var(--s-3)" }}>
                    <button type="button" className="btn" onClick={clearFilters}>
                      Show all
                    </button>
                  </span>
                </Empty>
              )
            ) : (
              <div className="tbl-wrap" style={{ border: 0, maxHeight: 520 }}>
                <table className="tbl">
                  <thead>
                    <tr>
                      <th style={{ width: 40 }} aria-sort={ariaSort(sortKey === "priority", dir)}>
                        <SortHeader
                          label="Sev"
                          sortKey="priority"
                          active={sortKey === "priority"}
                          dir={dir}
                          onSort={onSort}
                          title="Sort by priority — severity first, then whatever nobody has acknowledged"
                        />
                      </th>
                      <th aria-sort={ariaSort(sortKey === "equip", dir)}>
                        <SortHeader
                          label="Equipment"
                          sortKey="equip"
                          active={sortKey === "equip"}
                          dir={dir}
                          onSort={onSort}
                        />
                      </th>
                      <th aria-sort={ariaSort(sortKey === "role", dir)}>
                        <SortHeader label="Point" sortKey="role" active={sortKey === "role"} dir={dir} onSort={onSort} />
                      </th>
                      <th className="is-num" title="The reading that raised the alarm, frozen at raise time">
                        Raised at
                      </th>
                      <th className="is-num" aria-sort={ariaSort(sortKey === "count", dir)}>
                        <SortHeader
                          label="Recur"
                          sortKey="count"
                          active={sortKey === "count"}
                          dir={dir}
                          onSort={onSort}
                          title="Times this condition re-raised while the alarm stayed open"
                        />
                      </th>
                      <th aria-sort={ariaSort(sortKey === "state", dir)}>
                        <SortHeader
                          label="State"
                          sortKey="state"
                          active={sortKey === "state"}
                          dir={dir}
                          onSort={onSort}
                        />
                      </th>
                      <th className="is-num" aria-sort={ariaSort(sortKey === "age", dir)}>
                        <SortHeader label="Age" sortKey="age" active={sortKey === "age"} dir={dir} onSort={onSort} />
                      </th>
                      <th>Acked by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => {
                      const b = bucketOf(a, now);
                      const isSel = a.id === selectedId;
                      return (
                        <tr
                          key={a.id}
                          className={isSel ? "is-clickable is-selected" : "is-clickable"}
                          onClick={() => setSelectedId(a.id)}
                        >
                          <td>
                            <StatusGlyph status={a.severity} />
                          </td>
                          <td className="is-strong">
                            {/* The row is clickable for the mouse; this is the
                                same action as a real button so the console is
                                reachable from the keyboard. `.tbl-sort` is the
                                system's bare-button reset. */}
                            <button
                              type="button"
                              className="tbl-sort"
                              aria-pressed={isSel}
                              onClick={() => setSelectedId(a.id)}
                            >
                              {a.equipId}
                              <span className="sr">— open alarm detail</span>
                            </button>
                          </td>
                          <td>{ROLE_META[a.role].label}</td>
                          <td className="is-num num">{formatReading(a.role, a.raisedValue)}</td>
                          <td className="is-num num">
                            {a.count > 1 ? `×${a.count}` : <span className="sr">Once</span>}
                          </td>
                          <td>
                            {/* Neutral, glyph-free: the severity glyph in the
                                first cell owns colour for this row. */}
                            <span className="pill pill-unknown" title={BUCKET_META[b].note}>
                              {BUCKET_META[b].label}
                            </span>
                          </td>
                          <td className="is-num num">{age(now - a.raisedAt)}</td>
                          <td>
                            {a.ackedBy ?? (
                              <span style={{ color: "var(--ink-3)" }} title="Nobody has acknowledged this alarm yet">
                                —
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {sel && selBucket && (
            <Panel
              label="Alarm detail"
              actions={<Chip onClick={() => setSelectedId(null)}>Close</Chip>}
            >
              <div className="stack" style={{ gap: "var(--s-4)" }}>
                <div className="stack" style={{ gap: "var(--s-2)" }}>
                  <div className="row" style={{ gap: "var(--s-2)", flexWrap: "wrap" }}>
                    <StatusPill status={sel.severity} />
                    <span className="pill pill-unknown" title={BUCKET_META[selBucket].note}>
                      {sel.state === "closed" ? "Closed" : BUCKET_META[selBucket].label}
                    </span>
                    <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                      {sel.id}
                    </span>
                  </div>
                  <div style={{ color: "var(--ink-1)", fontSize: "var(--t-body)", lineHeight: 1.5 }}>
                    {sel.message}
                  </div>
                  <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                    {sel.state === "closed"
                      ? "Closed — this alarm has left the console."
                      : selVisible
                        ? BUCKET_META[selBucket].note
                        : `${BUCKET_META[selBucket].note} Not shown by the current filter.`}
                  </span>
                </div>

                <dl className="kv">
                  <dt>Equipment</dt>
                  <dd>{sel.equipId}</dd>
                  <dt>Point</dt>
                  <dd>{ROLE_META[sel.role].label}</dd>
                  <dt>Raised at</dt>
                  <dd className="num">{formatReading(sel.role, sel.raisedValue)}</dd>
                  <dt>Raised</dt>
                  <dd className="num">
                    {clockTime(sel.raisedAt)} · {age(now - sel.raisedAt)}
                  </dd>
                  <dt>Recurrences</dt>
                  <dd className="num">{sel.count > 1 ? `×${sel.count}` : "Once"}</dd>
                  <dt>Acknowledged</dt>
                  <dd>
                    {sel.ackedAt !== undefined ? (
                      <span className="num">
                        {sel.ackedBy ?? "unnamed"} · {clockTime(sel.ackedAt)}
                      </span>
                    ) : (
                      <span title="No operator has taken responsibility for this alarm">— not yet</span>
                    )}
                  </dd>
                  <dt>Cleared</dt>
                  <dd>
                    {sel.clearedAt !== undefined ? (
                      <span className="num">{clockTime(sel.clearedAt)}</span>
                    ) : (
                      <span title="The condition is still present">— still present</span>
                    )}
                  </dd>
                  <dt>Shelved until</dt>
                  <dd>
                    {sel.shelvedUntil !== undefined ? (
                      <span className="num">
                        {clockTime(sel.shelvedUntil)}
                        {now >= sel.shelvedUntil ? " (expired)" : ""}
                      </span>
                    ) : (
                      <span title="This alarm has never been shelved">— never shelved</span>
                    )}
                  </dd>
                </dl>

                <div className="stack" style={{ gap: "var(--s-2)" }}>
                  <span className="cap">History</span>
                  <dl className="kv">
                    {timeline.map((e) => (
                      <div key={e.key} style={{ display: "contents" }}>
                        <dt className="num">{e.when === null ? "—" : clockTime(e.when)}</dt>
                        <dd style={{ whiteSpace: "normal", lineHeight: 1.5 }}>{e.text}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="stack" style={{ gap: "var(--s-2)" }}>
                  <span className="cap">Actions</span>
                  <div className="bar">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={!canAck}
                      onClick={() => plant.ackAlarm(sel.id)}
                      title={
                        canAck
                          ? "Take responsibility for this alarm"
                          : sel.state === "acked"
                            ? `Already acknowledged by ${sel.ackedBy ?? "an operator"}`
                            : "A closed alarm cannot be acknowledged"
                      }
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={!canDismiss}
                      onClick={() => plant.dismissAlarm(sel.id)}
                      title={
                        canDismiss
                          ? "Mark the transient as seen and close it"
                          : sel.state === "closed"
                            ? "This alarm is already closed"
                            : "Only a cleared alarm can be dismissed — a live condition must be acknowledged instead"
                      }
                    >
                      Dismiss
                    </button>
                  </div>
                  <div className="bar">
                    <span className="cap">Shelve</span>
                    {SHELVE_MINUTES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        className="btn"
                        disabled={!canShelve}
                        onClick={() => plant.shelveAlarm(sel.id, m)}
                        title={
                          canShelve
                            ? `Suppress this alarm for ${m} minutes`
                            : sel.state === "cleared"
                              ? "The condition is no longer present — shelving it would suppress nothing"
                              : "This alarm is closed"
                        }
                      >
                        <span className="num">{m < 60 ? m : m / 60}</span>
                        {m < 60 ? " min" : " h"}
                      </button>
                    ))}
                  </div>
                  <span
                    className="mono"
                    style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)", lineHeight: 1.5 }}
                  >
                    {sel.state === "cleared"
                      ? "The condition has gone. Dismiss records that you saw the transient; shelving is refused because there is nothing left to suppress."
                      : sel.state === "closed"
                        ? "Terminal state — this alarm accepts no further action."
                        : sel.state === "acked"
                          ? "Already acknowledged. It closes on its own when the condition clears."
                          : "Acknowledge says “I know”. Shelve says “stop telling me”, and expires on its own."}
                  </span>
                </div>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </Module>
  );
}
