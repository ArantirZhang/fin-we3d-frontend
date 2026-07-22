// Default BIM tags, keyed by BimPrimitive entity name.
//
// Engine tags are session-transient in the web player (nothing persists a
// level back to the .vpk), so the app is the durable home of its tag set:
// TagOverlay writes these into any primitive whose `tags_json` comes up
// empty — on first boot and again after every reload. Edit THIS file to
// change what the BMS pins; `node` must be a node name inside the
// primitive's BIM data (`data_path`), `offset` is local-space metres added
// to the node's AABB centre.
//
// Colors follow the status hues used across the BMS chrome.
export type TagSeed = {
  node: string;
  offset?: [number, number, number];
  text?: string;
  icon?: string;
  color?: string;
  size?: number;
  visible?: boolean;
};

export const TAG_SEEDS: Record<string, TagSeed[]> = {
  bim_inf: [
    {
      node: "风口_风口_回风口_336162",
      offset: [0, 1, 0],
      text: "RETURN VENT 336162",
      color: "#00CCFF",
    },
    {
      node: "风口_风口_回风口_335829",
      offset: [0, 1, 0],
      text: "RETURN VENT 335829",
      color: "#FFB020",
    },
    {
      node: "风口_风口_送风口_336776",
      offset: [0, 1, 0],
      text: "SUPPLY VENT 336776",
      color: "#7CE38B",
    },
  ],
};
