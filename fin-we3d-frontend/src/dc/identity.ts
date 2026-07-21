// Users, roles and capabilities.
//
// This mirrors the westack access model deliberately, so the Users & Roles
// module is not inventing a permission scheme it will later have to unlearn:
// grants are (scope, level) pairs, levels are ordered and higher implies
// lower, and superuser bypasses every check. When the real backend is wired,
// `/auth/me` and `/api/users` map onto these types directly.
//
// Pure — no React, no I/O.

//! Page-level scopes. One per area of the product that can be granted
//! independently.
export const SCOPES = ["knowledge", "drivers", "users", "workflows"] as const;
export type Scope = (typeof SCOPES)[number];

//! Ordered. `config` implies `write` implies `read` — never model these as
//! independent flags, or "can configure but not read" becomes representable
//! and somebody will eventually grant it.
export const LEVELS = ["read", "write", "config"] as const;
export type Level = (typeof LEVELS)[number];

const LEVEL_RANK: Record<Level, number> = { read: 1, write: 2, config: 3 };

export const SCOPE_META: Record<Scope, { label: string; description: string }> = {
  knowledge: {
    label: "Knowledge",
    description: "Equipment model, points, tags and the entity graph",
  },
  drivers: {
    label: "Drivers",
    description: "Field connectors, link processes and protocol bindings",
  },
  users: { label: "Users", description: "Accounts, roles, capabilities and API tokens" },
  workflows: { label: "Workflows", description: "Flows, schedules and automated actions" },
};

export const LEVEL_META: Record<Level, { label: string; description: string }> = {
  read: { label: "Read", description: "View only" },
  write: { label: "Write", description: "View and modify records" },
  config: { label: "Config", description: "Modify structure, bindings and settings" },
};

export type Access = Partial<Record<Scope, Level>>;

export type Role = {
  id: string;
  name: string;
  description: string;
  access: Access;
  //! Built-in roles cannot be deleted or have their grants edited. Every
  //! deployment needs a role that is guaranteed to still work after an
  //! operator has been experimenting with the permission editor.
  builtIn: boolean;
};

export type User = {
  id: string;
  email: string;
  displayName: string;
  superuser: boolean;
  active: boolean;
  roleIds: string[];
  lastSeenAt?: number;
};

export type ApiToken = {
  id: string;
  //! Display prefix only. The full token is shown exactly once, at creation,
  //! and never stored in a form the UI can read back — mirroring westack,
  //! which keeps only a hash.
  prefix: string;
  label: string;
  ownerId: string;
  createdAt: number;
  expiresAt?: number;
  lastUsedAt?: number;
};

//! Effective access for a user: the highest level granted by any of their
//! roles, per scope. Superusers get `config` on everything.
//!
//! Union-of-maximum is the only safe combination rule. Intersection would
//! make adding a role able to *remove* access, which no operator expects.
export function effectiveAccess(user: User, roles: Role[]): Access {
  if (user.superuser) {
    return { knowledge: "config", drivers: "config", users: "config", workflows: "config" };
  }
  const byId = new Map(roles.map((r) => [r.id, r]));
  const out: Access = {};
  for (const roleId of user.roleIds) {
    const role = byId.get(roleId);
    if (!role) continue;
    for (const scope of SCOPES) {
      const granted = role.access[scope];
      if (!granted) continue;
      const current = out[scope];
      if (!current || LEVEL_RANK[granted] > LEVEL_RANK[current]) out[scope] = granted;
    }
  }
  return out;
}

//! Does this access satisfy a (scope, level) requirement?
export function allows(access: Access, scope: Scope, level: Level): boolean {
  const granted = access[scope];
  return granted !== undefined && LEVEL_RANK[granted] >= LEVEL_RANK[level];
}

//! An inactive user is denied everything regardless of roles — deactivation
//! must be a single switch that cannot be defeated by a role grant.
export function canAccess(user: User, roles: Role[], scope: Scope, level: Level): boolean {
  if (!user.active) return false;
  return allows(effectiveAccess(user, roles), scope, level);
}

export const ROLE_FIXTURE: Role[] = [
  {
    id: "role-superuser",
    name: "Superuser",
    description: "Unrestricted. Bypasses every capability check.",
    access: { knowledge: "config", drivers: "config", users: "config", workflows: "config" },
    builtIn: true,
  },
  {
    id: "role-operator",
    name: "Operator",
    description: "Day-to-day plant operation: acknowledge alarms, read every point.",
    access: { knowledge: "write", drivers: "read", workflows: "read" },
    builtIn: true,
  },
  {
    id: "role-viewer",
    name: "Viewer",
    description: "Read-only across the plant. Cannot acknowledge or command.",
    access: { knowledge: "read", drivers: "read", workflows: "read" },
    builtIn: true,
  },
  {
    id: "role-engineer",
    name: "Controls engineer",
    description: "Commissioning: edit bindings, thresholds and driver configuration.",
    access: { knowledge: "config", drivers: "config", workflows: "write" },
    builtIn: false,
  },
  {
    id: "role-energy",
    name: "Energy analyst",
    description: "Trends, energy and reporting. No control authority.",
    access: { knowledge: "read", workflows: "read" },
    builtIn: false,
  },
];

export const USER_FIXTURE: User[] = [
  {
    id: "usr-01",
    email: "chen.wei@example.cn",
    displayName: "Chen Wei",
    superuser: true,
    active: true,
    roleIds: ["role-superuser"],
    lastSeenAt: Date.now() - 4 * 60_000,
  },
  {
    id: "usr-02",
    email: "liu.yang@example.cn",
    displayName: "Liu Yang",
    superuser: false,
    active: true,
    roleIds: ["role-operator"],
    lastSeenAt: Date.now() - 90_000,
  },
  {
    id: "usr-03",
    email: "zhang.min@example.cn",
    displayName: "Zhang Min",
    superuser: false,
    active: true,
    roleIds: ["role-engineer", "role-operator"],
    lastSeenAt: Date.now() - 42 * 60_000,
  },
  {
    id: "usr-04",
    email: "wang.lei@example.cn",
    displayName: "Wang Lei",
    superuser: false,
    active: true,
    roleIds: ["role-energy"],
    lastSeenAt: Date.now() - 3 * 3_600_000,
  },
  {
    id: "usr-05",
    email: "contractor@vendor.example",
    displayName: "HVAC contractor",
    superuser: false,
    active: false,
    roleIds: ["role-viewer"],
    lastSeenAt: Date.now() - 26 * 3_600_000,
  },
];

export const TOKEN_FIXTURE: ApiToken[] = [
  {
    id: "tok-01",
    prefix: "wat_999fc4",
    label: "We3D frontend (dev)",
    ownerId: "usr-01",
    createdAt: Date.now() - 12 * 86_400_000,
    lastUsedAt: Date.now() - 30_000,
  },
  {
    id: "tok-02",
    prefix: "wat_2b81ee",
    label: "Reporting export job",
    ownerId: "usr-04",
    createdAt: Date.now() - 60 * 86_400_000,
    expiresAt: Date.now() + 30 * 86_400_000,
    lastUsedAt: Date.now() - 6 * 3_600_000,
  },
];
