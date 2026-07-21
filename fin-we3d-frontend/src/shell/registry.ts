// The module registry. One entry per product module; the shell derives
// navigation, routing and the scene's visibility from this list alone.
//
// `spatial` is the load-bearing field: it declares whether a module renders
// over the live 3D scene. The shell reads it to show or hide the scene layer
// WITHOUT unmounting the iframe. Adding a module is adding a row here.
import type { ComponentType } from "react";

export type ModuleId =
  | "dashboard"
  | "live"
  | "alarms"
  | "trends"
  | "graphics"
  | "assets"
  | "device"
  | "energy"
  | "users"
  | "settings";

export type ModuleDef = {
  id: ModuleId;
  label: string;
  //! Two lines in the spine. Kept short enough to fit 60px without wrapping.
  short: string;
  glyph: string;
  //! Renders over the 3D scene (translucent chrome) rather than on the
  //! opaque data substrate.
  spatial: boolean;
  Component: ComponentType;
};

export type ModuleRegistry = readonly ModuleDef[];

//! Route id ↔ hash. Hash routing rather than the history API because the app
//! is served as static files from a Fantom module in production, where a
//! catch-all rewrite is not available.
export function hashFor(id: ModuleId): string {
  return `#/${id}`;
}

export function idFromHash(hash: string, fallback: ModuleId): ModuleId {
  const raw = hash.replace(/^#\/?/, "").split("/")[0] ?? "";
  return (MODULE_IDS as readonly string[]).includes(raw) ? (raw as ModuleId) : fallback;
}

export const MODULE_IDS: readonly ModuleId[] = [
  "dashboard",
  "live",
  "alarms",
  "trends",
  "graphics",
  "assets",
  "device",
  "energy",
  "users",
  "settings",
];
