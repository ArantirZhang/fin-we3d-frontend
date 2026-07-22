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
// The Siemens hall's BIM data (bim/bim_inf.dtz) carries three node
// categories: 数据设备_服务器机柜_服务器_* (32 server racks — ids match the
// AirVent-Heat entities), 风口_风口_回风口_* (24 return vents),
// 风口_风口_送风口_* (12 supply vents). Colors below follow category:
// neutral ink for racks, amber for return air, green for supply air.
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
    // -- server racks (pin floats above the cabinet) --
    { node: "数据设备_服务器机柜_服务器_334851", offset: [0, 1.2, 0], text: "RACK 01", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335733", offset: [0, 1.2, 0], text: "RACK 05", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335762", offset: [0, 1.2, 0], text: "RACK 09", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335791", offset: [0, 1.2, 0], text: "RACK 17", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335796", offset: [0, 1.2, 0], text: "RACK 22", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335806", offset: [0, 1.2, 0], text: "RACK 32", color: "#EAF4F4" },
    // -- return-air vents (ceiling) --
    { node: "风口_风口_回风口_335829", offset: [0, 0.6, 0], text: "RETURN 335829", color: "#FFB020" },
    { node: "风口_风口_回风口_336162", offset: [0, 0.6, 0], text: "RETURN 336162", color: "#FFB020" },
    { node: "风口_风口_回风口_336493", offset: [0, 0.6, 0], text: "RETURN 336493", color: "#FFB020" },
    // -- supply-air vents (ceiling) --
    { node: "风口_风口_送风口_336776", offset: [0, 0.6, 0], text: "SUPPLY 336776", color: "#7CE38B" },
    { node: "风口_风口_送风口_337088", offset: [0, 0.6, 0], text: "SUPPLY 337088", color: "#7CE38B" },
  ],
};
