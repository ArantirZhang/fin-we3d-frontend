// Default BIM tags, keyed by BimPrimitive entity name.
//
// Engine tags are session-transient in the web player (nothing persists a
// level back to the .vpk), so the app is the durable home of its tag set:
// TagOverlay reconciles these into each primitive on its self-heal tick —
// on first boot and again after every reload. Edit THIS file to change what
// the BMS pins; `node` must be a node name inside the primitive's BIM data
// (`data_path`), `offset` is local-space metres added to the node's AABB
// centre.
//
// The Siemens hall's BIM data (bim/bim_inf.dtz) carries three node
// categories, ALL of them tagged below (68 nodes total):
// 数据设备_服务器机柜_服务器_* (32 server racks — RACK NN numbered by
// ascending element id), 风口_风口_回风口_* (24 return vents),
// 风口_风口_送风口_* (12 supply vents). Vent labels are the FIN-haystack
// `dis` names verbatim ("Return Vent 01" …), which number by ascending
// element id too — the same convention as the racks, so labels here and in
// the westack/FIN equip world always agree. Colors follow category:
// neutral ink for racks, amber for return air, green for supply air.
export type TagSeed = {
  node: string;
  offset?: [number, number, number];
  text?: string;
  icon?: string;
  color?: string;
  size?: number;
  visible?: boolean;
  //! BMS equipment this tag stands for (page-side only: the engine ignores
  //! unknown fields on the tags write and tags_json never carries it, so the
  //! Live page resolves clicks against THIS file). Only RACK 01–08 have a
  //! plant-fixture counterpart today (rack-01..rack-08); the rack-number ↔
  //! Servers-entity pairing is by convention, not surveyed. Bind a vent by
  //! adding its vent-* equipId here.
  equipId?: string;
};

export type TagCategory = "rack" | "return" | "supply";

//! Category by BIM node-name convention; null for nodes outside the three
//! known families (callers must treat null as "always visible").
export function tagCategory(node: string): TagCategory | null {
  if (node.startsWith("数据设备_")) return "rack";
  if (node.includes("回风口")) return "return";
  if (node.includes("送风口")) return "supply";
  return null;
}

//! node → equipId for every seed that declares one, across all primitives.
export function tagEquipIds(): Map<string, string> {
  const out = new Map<string, string>();
  for (const seeds of Object.values(TAG_SEEDS)) {
    for (const s of seeds) if (s.equipId) out.set(s.node, s.equipId);
  }
  return out;
}

export const TAG_SEEDS: Record<string, TagSeed[]> = {
  bim_inf: [
    // -- server racks (pin floats above the cabinet; RACK NN = ascending element-id order) --
    { node: "数据设备_服务器机柜_服务器_334851", offset: [0, 1.2, 0], text: "RACK 01", equipId: "rack-01", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335680", offset: [0, 1.2, 0], text: "RACK 02", equipId: "rack-02", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335707", offset: [0, 1.2, 0], text: "RACK 03", equipId: "rack-03", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335708", offset: [0, 1.2, 0], text: "RACK 04", equipId: "rack-04", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335733", offset: [0, 1.2, 0], text: "RACK 05", equipId: "rack-05", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335734", offset: [0, 1.2, 0], text: "RACK 06", equipId: "rack-06", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335742", offset: [0, 1.2, 0], text: "RACK 07", equipId: "rack-07", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335743", offset: [0, 1.2, 0], text: "RACK 08", equipId: "rack-08", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335762", offset: [0, 1.2, 0], text: "RACK 09", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335763", offset: [0, 1.2, 0], text: "RACK 10", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335764", offset: [0, 1.2, 0], text: "RACK 11", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335765", offset: [0, 1.2, 0], text: "RACK 12", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335771", offset: [0, 1.2, 0], text: "RACK 13", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335772", offset: [0, 1.2, 0], text: "RACK 14", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335773", offset: [0, 1.2, 0], text: "RACK 15", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335774", offset: [0, 1.2, 0], text: "RACK 16", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335791", offset: [0, 1.2, 0], text: "RACK 17", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335792", offset: [0, 1.2, 0], text: "RACK 18", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335793", offset: [0, 1.2, 0], text: "RACK 19", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335794", offset: [0, 1.2, 0], text: "RACK 20", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335795", offset: [0, 1.2, 0], text: "RACK 21", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335796", offset: [0, 1.2, 0], text: "RACK 22", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335797", offset: [0, 1.2, 0], text: "RACK 23", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335798", offset: [0, 1.2, 0], text: "RACK 24", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335799", offset: [0, 1.2, 0], text: "RACK 25", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335800", offset: [0, 1.2, 0], text: "RACK 26", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335801", offset: [0, 1.2, 0], text: "RACK 27", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335802", offset: [0, 1.2, 0], text: "RACK 28", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335803", offset: [0, 1.2, 0], text: "RACK 29", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335804", offset: [0, 1.2, 0], text: "RACK 30", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335805", offset: [0, 1.2, 0], text: "RACK 31", color: "#EAF4F4" },
    { node: "数据设备_服务器机柜_服务器_335806", offset: [0, 1.2, 0], text: "RACK 32", color: "#EAF4F4" },
    // -- return-air vents (ceiling) --
    { node: "风口_风口_回风口_335829", offset: [0, 0.6, 0], text: "Return Vent 01", color: "#FFB020" },
    { node: "风口_风口_回风口_336032", offset: [0, 0.6, 0], text: "Return Vent 02", color: "#FFB020" },
    { node: "风口_风口_回风口_336040", offset: [0, 0.6, 0], text: "Return Vent 03", color: "#FFB020" },
    { node: "风口_风口_回风口_336050", offset: [0, 0.6, 0], text: "Return Vent 04", color: "#FFB020" },
    { node: "风口_风口_回风口_336131", offset: [0, 0.6, 0], text: "Return Vent 05", color: "#FFB020" },
    { node: "风口_风口_回风口_336139", offset: [0, 0.6, 0], text: "Return Vent 06", color: "#FFB020" },
    { node: "风口_风口_回风口_336158", offset: [0, 0.6, 0], text: "Return Vent 07", color: "#FFB020" },
    { node: "风口_风口_回风口_336159", offset: [0, 0.6, 0], text: "Return Vent 08", color: "#FFB020" },
    { node: "风口_风口_回风口_336160", offset: [0, 0.6, 0], text: "Return Vent 09", color: "#FFB020" },
    { node: "风口_风口_回风口_336161", offset: [0, 0.6, 0], text: "Return Vent 10", color: "#FFB020" },
    { node: "风口_风口_回风口_336162", offset: [0, 0.6, 0], text: "Return Vent 11", color: "#FFB020" },
    { node: "风口_风口_回风口_336163", offset: [0, 0.6, 0], text: "Return Vent 12", color: "#FFB020" },
    { node: "风口_风口_回风口_336493", offset: [0, 0.6, 0], text: "Return Vent 13", color: "#FFB020" },
    { node: "风口_风口_回风口_336494", offset: [0, 0.6, 0], text: "Return Vent 14", color: "#FFB020" },
    { node: "风口_风口_回风口_336495", offset: [0, 0.6, 0], text: "Return Vent 15", color: "#FFB020" },
    { node: "风口_风口_回风口_336496", offset: [0, 0.6, 0], text: "Return Vent 16", color: "#FFB020" },
    { node: "风口_风口_回风口_336497", offset: [0, 0.6, 0], text: "Return Vent 17", color: "#FFB020" },
    { node: "风口_风口_回风口_336498", offset: [0, 0.6, 0], text: "Return Vent 18", color: "#FFB020" },
    { node: "风口_风口_回风口_336727", offset: [0, 0.6, 0], text: "Return Vent 19", color: "#FFB020" },
    { node: "风口_风口_回风口_336728", offset: [0, 0.6, 0], text: "Return Vent 20", color: "#FFB020" },
    { node: "风口_风口_回风口_336729", offset: [0, 0.6, 0], text: "Return Vent 21", color: "#FFB020" },
    { node: "风口_风口_回风口_336730", offset: [0, 0.6, 0], text: "Return Vent 22", color: "#FFB020" },
    { node: "风口_风口_回风口_336731", offset: [0, 0.6, 0], text: "Return Vent 23", color: "#FFB020" },
    { node: "风口_风口_回风口_336732", offset: [0, 0.6, 0], text: "Return Vent 24", color: "#FFB020" },
    // -- supply-air vents (ceiling) --
    { node: "风口_风口_送风口_336776", offset: [0, 0.6, 0], text: "Supply Vent 01", color: "#7CE38B" },
    { node: "风口_风口_送风口_337046", offset: [0, 0.6, 0], text: "Supply Vent 02", color: "#7CE38B" },
    { node: "风口_风口_送风口_337088", offset: [0, 0.6, 0], text: "Supply Vent 03", color: "#7CE38B" },
    { node: "风口_风口_送风口_337089", offset: [0, 0.6, 0], text: "Supply Vent 04", color: "#7CE38B" },
    { node: "风口_风口_送风口_337097", offset: [0, 0.6, 0], text: "Supply Vent 05", color: "#7CE38B" },
    { node: "风口_风口_送风口_337098", offset: [0, 0.6, 0], text: "Supply Vent 06", color: "#7CE38B" },
    { node: "风口_风口_送风口_337132", offset: [0, 0.6, 0], text: "Supply Vent 07", color: "#7CE38B" },
    { node: "风口_风口_送风口_337133", offset: [0, 0.6, 0], text: "Supply Vent 08", color: "#7CE38B" },
    { node: "风口_风口_送风口_337134", offset: [0, 0.6, 0], text: "Supply Vent 09", color: "#7CE38B" },
    { node: "风口_风口_送风口_337135", offset: [0, 0.6, 0], text: "Supply Vent 10", color: "#7CE38B" },
    { node: "风口_风口_送风口_337136", offset: [0, 0.6, 0], text: "Supply Vent 11", color: "#7CE38B" },
    { node: "风口_风口_送风口_337137", offset: [0, 0.6, 0], text: "Supply Vent 12", color: "#7CE38B" },
  ],
};
