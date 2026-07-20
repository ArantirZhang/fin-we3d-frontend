// Presentation only — the floor/camera protocol lives in src/scene/commands.ts.
import type { HallConfig } from "../dc/config";
import { hallCommands, runSceneCommands } from "../scene/commands";

export function HallNav({
  halls,
  selected,
  onSelect,
}: {
  halls: HallConfig[];
  selected: string | null;
  onSelect: (hallId: string | null) => void;
}) {
  if (!halls.length) return null;

  const select = (hall: HallConfig | null) => {
    runSceneCommands(hallCommands(hall));
    onSelect(hall ? hall.id : null);
  };

  return (
    <nav className="hallnav">
      <span className="hallnav-label">Hall</span>
      {[...halls].reverse().map((h) => (
        <button
          key={h.id}
          type="button"
          title={h.label}
          className={"hallnav-btn" + (selected === h.id ? " is-active" : "")}
          onClick={() => select(selected === h.id ? null : h)}
        >
          {h.floor}F
        </button>
      ))}
      <button
        type="button"
        className={"hallnav-btn hallnav-all" + (selected === null ? " is-active" : "")}
        onClick={() => selected !== null && select(null)}
      >
        All
      </button>
    </nav>
  );
}
