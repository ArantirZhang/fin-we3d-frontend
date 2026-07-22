// Same-origin reverse proxy for westack's REST API, used ONLY by the dev/
// standalone Bun server (server.ts). The browser calls `/westack/api/...`; this
// forwards to `${WESTACK_URL}/api/...` with a server-side token, so no CORS is
// needed and the token never reaches the client. It is deliberately NOT an open
// relay: only `/westack/api/` forwards; anything else returns null and the
// caller falls through to its own routing.

const PREFIX = "/westack/";

// Plain call-signature type (not `typeof fetch`): bun-types merges a
// `preconnect` static onto the global `fetch`, which a test stub function
// doesn't have — using the narrower type here keeps stubbing type-safe.
type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export async function proxyWestack(
  req: Request,
  env: { url: string; token: string | undefined },
  fetchImpl: FetchFn = fetch,
): Promise<Response | null> {
  const { pathname, search } = new URL(req.url);
  if (!pathname.startsWith(`${PREFIX}api/`)) return null;

  if (!env.token) {
    return new Response("westack proxy: WESTACK_TOKEN is not set", { status: 503 });
  }

  const method = req.method.toUpperCase();
  if (!["GET", "POST", "PUT"].includes(method)) {
    return new Response(`westack proxy: method ${method} not allowed`, { status: 405 });
  }

  const rest = pathname.slice(PREFIX.length); // "api/..."
  const target = `${env.url.replace(/\/$/, "")}/${rest}${search}`;

  const headers = new Headers();
  headers.set("authorization", `Bearer ${env.token}`);
  const ct = req.headers.get("content-type");
  if (ct) headers.set("content-type", ct);

  const body = method === "GET" || method === "HEAD" ? undefined : await req.arrayBuffer();

  let upstream: Response;
  try {
    upstream = await fetchImpl(target, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (err instanceof Error && err.name === "TimeoutError") {
      return new Response("westack proxy: upstream timed out", { status: 504 });
    }
    return new Response("westack proxy: upstream unreachable", { status: 502 });
  }
  // Re-wrap so we control which headers reach the browser (drop hop-by-hop/CORS).
  const outHeaders = new Headers();
  const uct = upstream.headers.get("content-type");
  if (uct) outHeaders.set("content-type", uct);
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}
