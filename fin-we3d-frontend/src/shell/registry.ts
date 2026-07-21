// The module registry. One entry per product module; the shell derives
// navigation, routing and the scene's visibility from this list alone.
//
// `spatial` is the load-bearing field: it declares whether a module renders
// over the live 3D scene. The shell reads it to show or hide the scene layer
// WITHOUT unmounting the iframe. Adding a module is adding a row here.
import type { ComponentType } from "react";

//! Eight modules. `graphics` and `device` were folded into `live` and
//! `assets` respectively — the floorplan is a view of the same thing Live
//! monitors, and device detail is the detail half of the asset explorer.
//! Both were a route apart from their own master, which made selection a
//! navigation rather than a selection.
export type ModuleId =
  | "dashboard"
  | "live"
  | "alarms"
  | "trends"
  | "assets"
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

//! Routes that used to exist, mapped to where their content now lives. A
//! bookmark or an old link should land on the page that absorbed it rather
//! than silently falling back to the dashboard, which looks like the link
//! was simply wrong.
const LEGACY_ROUTES: Record<string, ModuleId> = {
  graphics: "live",
  device: "assets",
};

//! Is this string a live module id? Distinct from `idFromHash`, which also
//! resolves legacy routes — callers that need to know whether the URL names
//! a real module (rather than merely resolving to one) must ask this.
export function isModuleId(raw: string): raw is ModuleId {
  return (MODULE_IDS as readonly string[]).includes(raw);
}

export function idFromHash(hash: string, fallback: ModuleId): ModuleId {
  const raw = hash.replace(/^#\/?/, "").split("/")[0] ?? "";
  if ((MODULE_IDS as readonly string[]).includes(raw)) return raw as ModuleId;
  return LEGACY_ROUTES[raw] ?? fallback;
}

export const MODULE_IDS: readonly ModuleId[] = [
  "dashboard",
  "live",
  "alarms",
  "trends",
  "assets",
  "energy",
  "users",
  "settings",
];
