// Field connectors and their health.
//
// Shaped after westack's driver/link model so the Settings → Integrations
// module maps onto `/api/drivers`, `/api/driver-packages` and
// `/api/link-bindings` when the backend is wired. Pure — no React, no I/O.

export type ConnectorProtocol =
  | "bacnet"
  | "modbus"
  | "haystack"
  | "opcua"
  | "mqtt"
  | "snmp"
  | "we3d";

//! `degraded` is deliberately distinct from `down`: a connector that is up
//! but failing a fraction of its reads is the case that silently poisons a
//! BMS, because every individual point still looks plausible. It gets its
//! own state so it can be surfaced rather than rounded to "connected".
export type ConnectorState = "connected" | "degraded" | "down" | "disabled";

export type Connector = {
  id: string;
  name: string;
  protocol: ConnectorProtocol;
  state: ConnectorState;
  endpoint: string;
  //! Points this connector is responsible for delivering.
  pointCount: number;
  //! Points it has actually delivered a fresh sample for. The gap between
  //! this and `pointCount` is what `degraded` means, numerically.
  liveCount: number;
  lastSyncAt?: number;
  latencyMs?: number;
  message?: string;
};

export const PROTOCOL_META: Record<ConnectorProtocol, { label: string; transport: string }> = {
  bacnet: { label: "BACnet/IP", transport: "UDP 47808" },
  modbus: { label: "Modbus TCP", transport: "TCP 502" },
  haystack: { label: "Project Haystack", transport: "HTTPS" },
  opcua: { label: "OPC UA", transport: "TCP 4840" },
  mqtt: { label: "MQTT", transport: "TCP 1883" },
  snmp: { label: "SNMP", transport: "UDP 161" },
  we3d: { label: "We3D scene bridge", transport: "postMessage" },
};

export const STATE_META: Record<
  ConnectorState,
  { label: string; status: "ok" | "warn" | "alarm" | "stale" }
> = {
  connected: { label: "Connected", status: "ok" },
  degraded: { label: "Degraded", status: "warn" },
  down: { label: "Down", status: "alarm" },
  disabled: { label: "Disabled", status: "stale" },
};

//! Delivery ratio, or `undefined` when the connector claims no points —
//! 0/0 is not 0 %, and showing it as 0 % would flag a healthy idle
//! connector as totally failed.
export function deliveryRatio(c: Connector): number | undefined {
  if (c.pointCount <= 0) return undefined;
  return c.liveCount / c.pointCount;
}

//! Derive the state a connector's own numbers imply, independent of what it
//! reports about itself. A connector that says "connected" while delivering
//! 40 % of its points is degraded, and the UI should believe the arithmetic
//! rather than the self-report.
export function derivedState(c: Connector): ConnectorState {
  if (c.state === "disabled") return "disabled";
  const ratio = deliveryRatio(c);
  if (ratio === undefined) return c.state;
  if (ratio === 0) return "down";
  if (ratio < 0.95) return "degraded";
  return c.state === "down" ? "degraded" : "connected";
}

export const CONNECTOR_FIXTURE: Connector[] = [
  {
    id: "con-bacnet-1",
    name: "Data hall — CRAC & vents",
    protocol: "bacnet",
    state: "connected",
    endpoint: "10.32.4.11:47808",
    pointCount: 128,
    liveCount: 128,
    lastSyncAt: Date.now() - 1_000,
    latencyMs: 42,
  },
  {
    id: "con-modbus-1",
    name: "Chiller plant loop",
    protocol: "modbus",
    state: "connected",
    endpoint: "10.32.6.20:502",
    pointCount: 64,
    liveCount: 61,
    lastSyncAt: Date.now() - 2_000,
    latencyMs: 88,
    message: "3 registers timing out on unit 04",
  },
  {
    id: "con-modbus-2",
    name: "Switchgear metering",
    protocol: "modbus",
    state: "connected",
    endpoint: "10.32.2.8:502",
    pointCount: 126,
    liveCount: 126,
    lastSyncAt: Date.now() - 1_500,
    latencyMs: 51,
  },
  {
    id: "con-snmp-1",
    name: "Rack PDUs",
    protocol: "snmp",
    state: "degraded",
    endpoint: "10.32.8.0/24",
    pointCount: 32,
    liveCount: 19,
    lastSyncAt: Date.now() - 21_000,
    latencyMs: 340,
    message: "13 PDUs not responding to walk — check VLAN 8 uplink",
  },
  {
    id: "con-haystack-1",
    name: "FIN supervisor",
    protocol: "haystack",
    state: "connected",
    endpoint: "https://fin.example.cn/api/dc",
    pointCount: 0,
    liveCount: 0,
    lastSyncAt: Date.now() - 60_000,
    latencyMs: 120,
    message: "Model sync only — no points bound yet",
  },
  {
    id: "con-we3d-1",
    name: "We3D scene bridge",
    protocol: "we3d",
    state: "connected",
    endpoint: "iframe://We3D_ra",
    pointCount: 0,
    liveCount: 0,
    lastSyncAt: Date.now() - 500,
    message: "Camera focus only — per-rack tint needs scene authoring",
  },
  {
    id: "con-opcua-1",
    name: "Fire & VESDA",
    protocol: "opcua",
    state: "down",
    endpoint: "opc.tcp://10.32.9.5:4840",
    pointCount: 48,
    liveCount: 0,
    lastSyncAt: Date.now() - 47 * 60_000,
    message: "Connection refused — certificate expired 2026-07-18",
  },
  {
    id: "con-mqtt-1",
    name: "Environmental sensors (pilot)",
    protocol: "mqtt",
    state: "disabled",
    endpoint: "mqtt://10.32.12.3:1883",
    pointCount: 24,
    liveCount: 0,
    message: "Disabled pending commissioning sign-off",
  },
];
