// The registry instance. Order here is the order in the spine.
import { AlarmsModule } from "../modules/Alarms";
import { AssetsModule } from "../modules/Assets";
import { DashboardModule } from "../modules/Dashboard";
import { DeviceModule } from "../modules/Device";
import { EnergyModule } from "../modules/Energy";
import { GraphicsModule } from "../modules/Graphics";
import { LiveModule } from "../modules/Live";
import { SettingsModule } from "../modules/Settings";
import { TrendsModule } from "../modules/Trends";
import { UsersModule } from "../modules/Users";
import type { ModuleRegistry } from "./registry";

export const MODULES: ModuleRegistry = [
  { id: "dashboard", label: "Dashboard", short: "Dash", glyph: "◈", spatial: false, Component: DashboardModule },
  { id: "live", label: "Live Monitoring", short: "Live", glyph: "◉", spatial: true, Component: LiveModule },
  { id: "alarms", label: "Alarms", short: "Alarm", glyph: "▲", spatial: false, Component: AlarmsModule },
  { id: "trends", label: "Trends", short: "Trend", glyph: "◞", spatial: false, Component: TrendsModule },
  { id: "graphics", label: "Graphics / Floorplan", short: "Plan", glyph: "▦", spatial: true, Component: GraphicsModule },
  { id: "assets", label: "Assets", short: "Asset", glyph: "☰", spatial: false, Component: AssetsModule },
  // Data, not spatial — deliberately. Device Detail is a dense screen (a
  // points table, a threshold chart, a binding list), and rendering that over
  // a live 3D render is exactly the legibility problem the two-substrate
  // split exists to prevent: the scene panning onto a bright surface pushes
  // table text below usable contrast. Camera focus still fires on mount, so
  // the scene is already framed on this device when the operator switches to
  // Live or Graphics.
  { id: "device", label: "Device Detail", short: "Device", glyph: "⬡", spatial: false, Component: DeviceModule },
  { id: "energy", label: "Energy", short: "Energy", glyph: "⚡", spatial: false, Component: EnergyModule },
  { id: "users", label: "Users & Roles", short: "Users", glyph: "◐", spatial: false, Component: UsersModule },
  { id: "settings", label: "Settings / Integrations", short: "Config", glyph: "⚙", spatial: false, Component: SettingsModule },
];
