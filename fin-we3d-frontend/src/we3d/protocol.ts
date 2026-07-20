// Message envelopes and the equip-binding model shared by the FIN mixin,
// the editor page relay, and (server-side) the model.json examples.

// Parent → player (relayed verbatim by the editor page): a WE3D_CAPI call.
export type PlayerAction = { action: string; params: unknown[] };

// Player → parent (relayed verbatim by the editor page). Known cmds:
// "onstartup" plus whatever the level posts via NotifyHostWindow
// ("equip_click", "ctrl_change", "equip_move_saved", ...).
export type PlayerEvent = { cmd: string; data?: Record<string, unknown> };

// Mixin → editor page control message (consumed by the page, not relayed).
export const SET_EDIT_MODE = "set_edit_mode";
export type SetEditModeMsg = { we3d: typeof SET_EDIT_MODE; value: boolean };

// equipBindingsJson model (see we3dExt/res/components/we3dViewer/model.json).
export type PointBinding = {
  name: string;
  ref: string;
  kind?: string;
  unit?: string;
  format?: string;
};
export type ColorBinding = { rule: string };
export type GroupBinding = { group: string; binding: string; ref: string; kind?: string };
export type CtrlBinding = { ref: string; writeOnClick?: boolean };
export type EquipBinding = {
  equipId: string;
  equipRef: string;
  points?: PointBinding[];
  colorBinding?: ColorBinding;
  groupBindings?: GroupBinding[];
  ctrlBinding?: CtrlBinding;
};
