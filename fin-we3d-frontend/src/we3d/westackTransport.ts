// Shared westack API transport for the browser clients — the binding engine
// (we3d/westack.ts) and the equip/point data (dc/westack-dc.ts). Two transports,
// chosen at call time:
//
//  • STANDALONE (the dev/prod Bun server, server.ts): westack is reached
//    through the same-origin `/westack/api` proxy, which injects a server-side
//    token (see westackProxy.ts) — the app needs no auth of its own.
//  • HOSTED under a westack mount (`/apps/<slug>/`, the static build or the
//    ~dev proxy): there is NO proxy. The app is same-origin with westack
//    itself, so it calls `/api` directly and authenticates with the USER's own
//    session (refresh cookie → access token) — the pattern westack's app
//    runtime shim uses.
//
// `appBase()` is "" only when standalone, so it discriminates the two without a
// build-time flag. Unit-testable with a stubbed fetch: appBase() is "" in the
// happy-dom test env, so callers get the standalone /westack/api path their
// fixtures assert.
import { appBase } from "./appBase";

// Plain call-signature (not `typeof fetch`, whose merged `preconnect` static a
// test stub lacks) — matches westackProxy.ts's FetchFn so a stub types cleanly.
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export const isHosted = (): boolean => appBase() !== "";
export const apiBase = (): string => (isHosted() ? "/api" : "/westack/api");

// Cached access token for the hosted path; fetched lazily and refreshed on 401.
// Module-level, so every westack client shares one token.
let accessToken: string | null = null;
async function refreshAccessToken(fetchImpl: FetchFn): Promise<string> {
  const res = await fetchImpl("/auth/refresh", { method: "POST", credentials: "include" });
  if (!res.ok) throw new Error(`westack /auth/refresh → ${res.status}`);
  const body = (await res.json()) as { accessToken?: string };
  if (!body.accessToken) throw new Error("westack /auth/refresh returned no accessToken");
  accessToken = body.accessToken;
  return accessToken;
}

/** Fetch a westack API PATH (e.g. "/entities?limit=500"). Standalone: straight
 * through the token-injecting proxy. Hosted: attach the session Bearer token,
 * retrying once on a 401 with a freshly refreshed token (the 15-minute access
 * token expiring mid-session). */
export async function wsFetch(
  path: string,
  init: RequestInit = {},
  fetchImpl: FetchFn = fetch,
): Promise<Response> {
  const url = `${apiBase()}${path}`;
  if (!isHosted()) return fetchImpl(url, init);
  const send = (tok: string): Promise<Response> =>
    fetchImpl(url, {
      ...init,
      credentials: "include",
      headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${tok}` },
    });
  let res = await send(accessToken ?? (await refreshAccessToken(fetchImpl)));
  if (res.status === 401) res = await send(await refreshAccessToken(fetchImpl));
  return res;
}
