// The registry instance. Order here is the order in the spine.
import { AlarmsModule } from "../modules/Alarms";
import { AssetsModule } from "../modules/Assets";
import { DashboardModule } from "../modules/Dashboard";
import { EnergyModule } from "../modules/Energy";
import { LiveModule } from "../modules/Live";
import { SettingsModule } from "../modules/Settings";
import { TrendsModule } from "../modules/Trends";
import { UsersModule } from "../modules/Users";
import type { ModuleRegistry } from "./registry";

export const MODULES: ModuleRegistry = [
  { id: "dashboard", label: "Dashboard", short: "Dash", glyph: "◈", spatial: false, Component: DashboardModule },

  // Spatial, but only in its 3D view — the module passes `spatial={view ===
  // "scene"}` to <Module> so the 2D floorplan gets the opaque substrate.
  // This flag governs only whether the shell REVEALS the scene layer, which
  // it should for both views: keeping it revealed means switching to 3D is
  // instant rather than a re-boot.
  { id: "live", label: "Live & Floorplan", short: "Live", glyph: "◉", spatial: true, Component: LiveModule },

  { id: "alarms", label: "Alarms", short: "Alarm", glyph: "▲", spatial: false, Component: AlarmsModule },
  { id: "trends", label: "Trends", short: "Trend", glyph: "◞", spatial: false, Component: TrendsModule },

  // Data, not spatial — deliberately. The device detail half of this module
  // is dense (a points table, a threshold chart, a binding list), and
  // rendering that over a live 3D render is exactly the legibility problem
  // the two-substrate split exists to prevent. Camera focus still fires on
  // selection, so the scene is already framed on the device when the
  // operator switches to Live.
  { id: "assets", label: "Assets & Devices", short: "Asset", glyph: "☰", spatial: false, Component: AssetsModule },

  { id: "energy", label: "Energy", short: "Energy", glyph: "⚡", spatial: false, Component: EnergyModule },
  { id: "users", label: "Users & Roles", short: "Users", glyph: "◐", spatial: false, Component: UsersModule },
  { id: "settings", label: "Settings / Integrations", short: "Config", glyph: "⚙", spatial: false, Component: SettingsModule },
];
