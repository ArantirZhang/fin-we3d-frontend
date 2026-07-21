// Users & Roles — access administration.
//
// The screen exists to answer the one question a role list cannot: what can
// this account actually do? Roles combine by union-of-maximum and levels imply
// downward, so reading a user's role names tells an admin almost nothing.
// Effective access is therefore computed here and attributed back to the role
// that won each scope, and the capability matrix makes the implication
// (config implies write implies read) visible rather than folklore.
//
// No live plant data reaches this module. It renders the identity fixture and
// writes nothing back — every control that would mutate is either disabled or
// says so out loud.
import { useMemo, useState } from "react";

import {
  LEVELS,
  LEVEL_META,
  ROLE_FIXTURE,
  SCOPES,
  SCOPE_META,
  TOKEN_FIXTURE,
  USER_FIXTURE,
  allows,
  canAccess,
  effectiveAccess,
} from "../dc/identity";
import type { Role, User } from "../dc/identity";
import { Chip, Empty, Module, Panel, StatusPill, Tile, age } from "../ui/prim";
import { StatusGlyph } from "../ui/StatusGlyph";

type UserSortKey = "name" | "email" | "seen";

// A user who has never signed in sorts to the far end rather than to "now" —
// an absent timestamp is not a recent one.
function seenOf(u: User): number {
  return u.lastSeenAt ?? -Infinity;
}

// Expiry reads forward. age() is worded for the past and returns "—" for a
// negative interval, so reusing it directly would silently hide a live expiry
// date; borrowing only its wording keeps the two consistent.
function until(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  if (ms <= 0) return "expired";
  return `in ${age(ms).replace(" ago", "")}`;
}

// One-line summary of a role's grants, for the roles table. The matrix is
// where the implication is read; this is just the shape of the grant.
function grantSummary(role: Role): string {
  const parts = SCOPES.flatMap((scope) => {
    const level = role.access[scope];
    return level ? [`${SCOPE_META[scope].label} ${LEVEL_META[level].label}`] : [];
  });
  return parts.length === 0 ? "—" : parts.join(" · ");
}

export function UsersModule() {
  // Ages are measured from mount. Nothing on this screen streams, so a ticking
  // clock would only spend motion on news the module does not have.
  const [now] = useState(() => Date.now());
  const [userId, setUserId] = useState<string | null>(USER_FIXTURE[0]?.id ?? null);
  const [roleId, setRoleId] = useState<string | null>(ROLE_FIXTURE[0]?.id ?? null);
  const [sort, setSort] = useState<{ key: UserSortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);

  const userById = useMemo(() => new Map(USER_FIXTURE.map((u) => [u.id, u])), []);
  const roleById = useMemo(() => new Map(ROLE_FIXTURE.map((r) => [r.id, r])), []);

  const activeCount = USER_FIXTURE.filter((u) => u.active).length;
  const superCount = USER_FIXTURE.filter((u) => u.superuser).length;
  const builtInCount = ROLE_FIXTURE.filter((r) => r.builtIn).length;
  const expiringCount = TOKEN_FIXTURE.filter((t) => t.expiresAt !== undefined).length;

  const sortedUsers = useMemo(() => {
    const list = [...USER_FIXTURE];
    list.sort((a, b) => {
      const d =
        sort.key === "name"
          ? a.displayName.localeCompare(b.displayName)
          : sort.key === "email"
            ? a.email.localeCompare(b.email)
            : seenOf(a) - seenOf(b);
      return d * sort.dir;
    });
    return list;
  }, [sort]);

  const selectedUser = userId === null ? null : (userById.get(userId) ?? null);
  const selectedRole = roleId === null ? null : (roleById.get(roleId) ?? null);

  // Effective access, per scope, with the role that won it. Attribution is the
  // point: an admin removing a role needs to know which scopes lose their
  // winning grant, and effectiveAccess() alone collapses that away.
  const effRows = useMemo(() => {
    if (!selectedUser) return [];
    const eff = effectiveAccess(selectedUser, ROLE_FIXTURE);
    return SCOPES.map((scope) => {
      const level = eff[scope];
      // Superuser access comes from the bypass, not from any role, so there is
      // nothing honest to attribute it to.
      const via = selectedUser.superuser
        ? []
        : ROLE_FIXTURE.filter(
            (r) => selectedUser.roleIds.includes(r.id) && level !== undefined && r.access[scope] === level,
          );
      return {
        scope,
        level,
        via,
        inEffect: level !== undefined && canAccess(selectedUser, ROLE_FIXTURE, scope, level),
      };
    });
  }, [selectedUser]);

  function sortHeader(key: UserSortKey, label: string, numeric = false) {
    const on = sort.key === key;
    return (
      <th
        className={numeric ? "is-num" : undefined}
        aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
      >
        <button
          type="button"
          className="tbl-sort"
          onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: 1 }))}
        >
          {label}
          {on && (
            <span className="tbl-sort-arrow" aria-hidden="true">
              {sort.dir === 1 ? "▲" : "▼"}
            </span>
          )}
        </button>
      </th>
    );
  }

  return (
    <Module title="Users & Roles" note="Identity fixture · read-only">
      <div className="stack stagger" style={{ gap: "var(--s-4)" }}>
        {/* ---- headline tiles ---- */}
        <div className="tiles">
          <Tile label="Users" value={<span className="num">{USER_FIXTURE.length}</span>} sub="Accounts known to this deployment" />
          <Tile
            label="Active"
            value={<span className="num">{activeCount}</span>}
            status={activeCount < USER_FIXTURE.length ? "warn" : "ok"}
            sub={
              <>
                <span className="num">{USER_FIXTURE.length - activeCount}</span> deactivated — denied regardless of role
              </>
            }
          />
          <Tile
            label="Superusers"
            value={<span className="num">{superCount}</span>}
            status={superCount > 0 ? "warn" : "ok"}
            sub="Bypass every capability check"
          />
          <Tile
            label="Roles"
            value={<span className="num">{ROLE_FIXTURE.length}</span>}
            sub={
              <>
                <span className="num">{builtInCount}</span> built-in ·{" "}
                <span className="num">{ROLE_FIXTURE.length - builtInCount}</span> custom
              </>
            }
          />
          <Tile
            label="API tokens"
            value={<span className="num">{TOKEN_FIXTURE.length}</span>}
            sub={
              <>
                <span className="num">{expiringCount}</span> with an expiry date
              </>
            }
          />
        </div>

        {/* ---- users + the account detail ---- */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.5fr) minmax(0, 1fr)", gap: "var(--s-3)" }}>
          <Panel label="Accounts" flush>
            <div className="tbl-wrap" style={{ border: 0 }}>
              <table className="tbl">
                <thead>
                  <tr>
                    {sortHeader("name", "Name")}
                    {sortHeader("email", "Email")}
                    <th>Account</th>
                    <th>Superuser</th>
                    <th>Roles</th>
                    {sortHeader("seen", "Last seen", true)}
                  </tr>
                </thead>
                <tbody>
                  {sortedUsers.map((u) => (
                    <tr
                      key={u.id}
                      className={u.id === userId ? "is-clickable is-selected" : "is-clickable"}
                      onClick={() => setUserId(u.id)}
                    >
                      <td className="is-strong">
                        {/* Selection has to be reachable by keyboard, so the row's
                            click target is a real button, not a handler on the tr. */}
                        <button type="button" className="tbl-sort" onClick={() => setUserId(u.id)}>
                          {u.displayName}
                        </button>
                      </td>
                      <td>{u.email}</td>
                      <td>
                        {u.active ? (
                          <StatusPill status="ok" label="Active" />
                        ) : (
                          <StatusPill status="stale" label="Inactive" />
                        )}
                      </td>
                      <td>{u.superuser ? <StatusPill status="warn" label="Superuser" /> : "—"}</td>
                      <td style={{ whiteSpace: "normal" }}>
                        {u.roleIds.length === 0
                          ? "—"
                          : u.roleIds.map((id) => roleById.get(id)?.name ?? id).join(", ")}
                      </td>
                      <td className="is-num num">{u.lastSeenAt === undefined ? "—" : age(now - u.lastSeenAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel label={selectedUser ? selectedUser.displayName : "Account detail"}>
            {!selectedUser ? (
              <Empty>Select an account to see what it can actually do.</Empty>
            ) : (
              <div className="stack">
                <div className="row" style={{ flexWrap: "wrap" }}>
                  {selectedUser.active ? (
                    <StatusPill status="ok" label="Active" />
                  ) : (
                    <StatusPill status="alarm" label="Deactivated" />
                  )}
                  {selectedUser.superuser && <StatusPill status="warn" label="Superuser" />}
                </div>

                {!selectedUser.active && (
                  <div className="banner" role="alert">
                    <StatusGlyph status="alarm" />
                    Deactivated. Every grant below is suspended — deactivation is a single switch
                    that no role can defeat, so this account is denied everything until it is
                    reactivated.
                  </div>
                )}

                <dl className="kv">
                  <dt>Email</dt>
                  <dd>{selectedUser.email}</dd>
                  <dt>User id</dt>
                  <dd>{selectedUser.id}</dd>
                  <dt>Roles</dt>
                  <dd>
                    {selectedUser.roleIds.length === 0
                      ? "—"
                      : selectedUser.roleIds.map((id) => roleById.get(id)?.name ?? id).join(", ")}
                  </dd>
                  <dt>Last seen</dt>
                  <dd>
                    {selectedUser.lastSeenAt === undefined ? "—" : age(now - selectedUser.lastSeenAt)}
                  </dd>
                </dl>

                {selectedUser.superuser && (
                  <div className="banner banner-warn">
                    <StatusGlyph status="warn" />
                    Superuser. Access below comes from the bypass, not from the assigned roles —
                    changing the role list will not narrow it.
                  </div>
                )}

                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Scope</th>
                        <th>Effective level</th>
                        <th>Granted by</th>
                        <th>In effect</th>
                      </tr>
                    </thead>
                    <tbody>
                      {effRows.map((r) => (
                        <tr key={r.scope}>
                          <td className="is-strong">{SCOPE_META[r.scope].label}</td>
                          <td>{r.level === undefined ? "—" : LEVEL_META[r.level].label}</td>
                          <td style={{ whiteSpace: "normal" }}>
                            {selectedUser.superuser
                              ? "Superuser bypass"
                              : r.via.length === 0
                                ? "—"
                                : r.via.map((role) => role.name).join(" · ")}
                          </td>
                          <td>
                            {r.inEffect ? (
                              <StatusPill status="ok" label="Allowed" />
                            ) : r.level === undefined ? (
                              <StatusPill status="stale" label="No access" />
                            ) : (
                              <StatusPill status="alarm" label="Suspended" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                  Roles combine by union-of-maximum: the highest level any assigned role grants wins
                  the scope. Adding a role can never take access away.
                </span>
              </div>
            )}
          </Panel>
        </div>

        {/* ---- roles + the capability matrix ---- */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.2fr) minmax(0, 1fr)", gap: "var(--s-3)" }}>
          <Panel label="Roles">
            <div className="stack">
              {deleteNotice !== null && (
                <div className="banner banner-warn">
                  <StatusGlyph status="warn" />
                  <span className="spacer">
                    Delete requested for {deleteNotice}. No mutation is wired in this build — the
                    identity fixture is read-only.
                  </span>
                  <Chip onClick={() => setDeleteNotice(null)}>Dismiss</Chip>
                </div>
              )}

              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Role</th>
                      <th>Grants</th>
                      <th>Origin</th>
                      <th>Controls</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROLE_FIXTURE.map((r) => (
                      <tr
                        key={r.id}
                        className={r.id === roleId ? "is-clickable is-selected" : "is-clickable"}
                        onClick={() => setRoleId(r.id)}
                      >
                        <td className="is-strong">
                          <button type="button" className="tbl-sort" onClick={() => setRoleId(r.id)}>
                            {r.name}
                          </button>
                        </td>
                        <td style={{ whiteSpace: "normal" }}>{grantSummary(r)}</td>
                        <td>
                          {r.builtIn ? (
                            <span className="pill pill-unknown">Built-in · locked</span>
                          ) : (
                            <span className="pill pill-stale">Custom</span>
                          )}
                        </td>
                        <td>
                          {/* Disabled, not hidden. An admin who cannot find the edit
                              control assumes the product is broken; one that is
                              visibly locked teaches the constraint. */}
                          <span className="row" style={{ gap: "var(--s-2)" }}>
                            <button
                              type="button"
                              className="btn"
                              disabled={r.builtIn}
                              title={
                                r.builtIn
                                  ? "Built-in role — grants cannot be edited"
                                  : `Open ${r.name} in the capability matrix`
                              }
                              onClick={() => setRoleId(r.id)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger"
                              disabled={r.builtIn}
                              title={
                                r.builtIn
                                  ? "Built-in role — cannot be deleted"
                                  : `Delete ${r.name}`
                              }
                              onClick={() => setDeleteNotice(r.name)}
                            >
                              Delete
                            </button>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                Built-in roles are locked so every deployment keeps a role that still works after
                someone has been experimenting in the permission editor.
              </span>
            </div>
          </Panel>

          <Panel label={selectedRole ? `Capabilities — ${selectedRole.name}` : "Capability matrix"}>
            {!selectedRole ? (
              <Empty>Select a role to see its capability matrix.</Empty>
            ) : (
              <div className="stack">
                <span style={{ fontSize: "var(--t-small)", color: "var(--ink-2)" }}>
                  {selectedRole.description}
                </span>

                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>Scope</th>
                        {LEVELS.map((l) => (
                          <th key={l} title={LEVEL_META[l].description}>
                            {LEVEL_META[l].label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {SCOPES.map((scope) => (
                        <tr key={scope}>
                          <td className="is-strong" title={SCOPE_META[scope].description}>
                            {SCOPE_META[scope].label}
                          </td>
                          {LEVELS.map((level) => {
                            // The grant is the one cell that was actually written down;
                            // allows() answers the real question — is this level
                            // available — and the difference between the two is the
                            // implication this matrix exists to show.
                            const exact = selectedRole.access[scope] === level;
                            const available = allows(selectedRole.access, scope, level);
                            return (
                              <td key={level}>
                                {exact ? (
                                  <StatusPill status="ok" label="Granted" />
                                ) : available ? (
                                  <StatusPill status="stale" label="Implied" />
                                ) : (
                                  "—"
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
                  Levels are ordered: Config implies Write implies Read. An implied cell is not a
                  second grant — it follows from the one grant in that row, which is why "can
                  configure but not read" is not representable in this model.
                </span>

                {selectedRole.builtIn && (
                  <div className="banner banner-warn">
                    <StatusGlyph status="warn" />
                    Built-in role. This matrix is fixed and cannot be edited or deleted.
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>

        {/* ---- API tokens ---- */}
        <Panel label="API tokens">
          <div className="stack">
            <div className="banner banner-warn">
              <StatusGlyph status="warn" />
              The full token value is shown exactly once, at creation. Only a hash is stored, so
              this screen cannot read one back — a lost token must be revoked and reissued.
            </div>

            {TOKEN_FIXTURE.length === 0 ? (
              <Empty>No API tokens have been issued.</Empty>
            ) : (
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Prefix</th>
                      <th>Label</th>
                      <th>Owner</th>
                      <th className="is-num">Created</th>
                      <th>Expires</th>
                      <th className="is-num">Last used</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TOKEN_FIXTURE.map((t) => {
                      const owner = userById.get(t.ownerId);
                      const remaining = t.expiresAt === undefined ? null : t.expiresAt - now;
                      return (
                        <tr key={t.id}>
                          <td className="is-strong num">{t.prefix}…</td>
                          <td style={{ whiteSpace: "normal" }}>{t.label}</td>
                          <td>{owner?.displayName ?? "—"}</td>
                          <td className="is-num num">{age(now - t.createdAt)}</td>
                          <td className="num">
                            {remaining === null ? (
                              "—"
                            ) : (
                              <span className="row" style={{ gap: "var(--s-2)" }}>
                                <StatusGlyph
                                  status={
                                    remaining <= 0 ? "alarm" : remaining < 14 * 86_400_000 ? "warn" : "ok"
                                  }
                                />
                                {until(remaining)}
                              </span>
                            )}
                          </td>
                          <td className="is-num num">
                            {t.lastUsedAt === undefined ? "—" : age(now - t.lastUsedAt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <span className="mono" style={{ fontSize: "var(--t-tiny)", color: "var(--ink-3)" }}>
              A token inherits its owner's effective access, so deactivating an account also stops
              every token it owns. An em dash under Expires means no expiry date is recorded.
            </span>
          </div>
        </Panel>
      </div>
    </Module>
  );
}
