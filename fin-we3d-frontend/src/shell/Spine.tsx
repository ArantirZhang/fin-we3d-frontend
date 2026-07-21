// The spine: navigation and plant vital signs fused into one rail.
//
// The design idea worth protecting — an operator should never have to leave
// the module they are in to learn that the plant needs them. The alarm count
// rides the nav item; the vitals sit at the foot of the same rail. Navigation
// and situational awareness are the same object.
import { Sparkline } from "../ui/charts";
import type { HistoryPoint } from "../dc/history";
import { hashFor, type ModuleDef, type ModuleId } from "./registry";

export type SpineProps = {
  modules: ModuleRegistryLike;
  active: ModuleId;
  onNavigate: (id: ModuleId) => void;
  //! Unacknowledged alarm/warn counts, badged onto the Alarms nav item.
  alarmCount: number;
  warnCount: number;
  pue: number | undefined;
  totalKw: number;
  loadTrend: HistoryPoint[];
  statusMix: { ok: number; warn: number; alarm: number };
};

type ModuleRegistryLike = readonly ModuleDef[];

export function Spine({
  modules,
  active,
  onNavigate,
  alarmCount,
  warnCount,
  pue,
  totalKw,
  loadTrend,
  statusMix,
}: SpineProps) {
  const mixTotal = statusMix.ok + statusMix.warn + statusMix.alarm;

  return (
    <nav className="spine" aria-label="Modules">
      <div className="spine-mark" title="Datacenter BMS">
        DC
      </div>

      <div className="spine-nav">
        {modules.map((m) => {
          const isActive = m.id === active;
          const badge = m.id === "alarms" ? alarmCount || warnCount : 0;
          const badgeIsAlarm = alarmCount > 0;
          return (
            <a
              key={m.id}
              href={hashFor(m.id)}
              className={isActive ? "spine-btn is-active" : "spine-btn"}
              aria-current={isActive ? "page" : undefined}
              title={m.label}
              onClick={(e) => {
                // Let modified clicks (new tab, new window) behave normally.
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                onNavigate(m.id);
              }}
            >
              <span className="spine-glyph" aria-hidden="true">
                {m.glyph}
              </span>
              <span className="spine-btn-label">{m.short}</span>
              {badge > 0 && (
                <span className={badgeIsAlarm ? "spine-badge" : "spine-badge is-warn"}>
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
              <span className="sr">
                {m.label}
                {badge > 0 ? `, ${badge} unacknowledged` : ""}
              </span>
            </a>
          );
        })}
      </div>

      <div className="spine-vitals">
        <div className="vital">
          <span className="vital-label">Plant</span>
          <div
            className="vital-bar"
            role="img"
            aria-label={`${statusMix.alarm} alarm, ${statusMix.warn} warning, ${statusMix.ok} normal`}
          >
            {mixTotal > 0 && (
              <>
                <span
                  className="vital-seg vital-seg-alarm"
                  style={{ width: `${(statusMix.alarm / mixTotal) * 100}%` }}
                />
                <span
                  className="vital-seg vital-seg-warn"
                  style={{ width: `${(statusMix.warn / mixTotal) * 100}%` }}
                />
                <span
                  className="vital-seg vital-seg-ok"
                  style={{ width: `${(statusMix.ok / mixTotal) * 100}%` }}
                />
              </>
            )}
          </div>
        </div>

        <div className="vital">
          <span className="vital-label">PUE</span>
          <span className="vital-value">{pue === undefined ? "—" : pue.toFixed(2)}</span>
        </div>

        <div className="vital">
          <span className="vital-label">Load</span>
          <Sparkline
            points={loadTrend}
            width={40}
            height={16}
            ariaLabel={`Total load trend, currently ${totalKw.toFixed(0)} kilowatts`}
          />
          <span className="vital-value" style={{ fontSize: "var(--t-tiny)" }}>
            {totalKw.toFixed(0)} kW
          </span>
        </div>
      </div>
    </nav>
  );
}
