# FIN Verification Spike — We3D module same-origin API access

Date: 2026-07-20
Scope: read-only investigation against the running local FIN instance at
`$FIN_HOME = /Users/arantir/workspace/projects/hetan` (SkySpark/Haxall build
3.1.5, listening on 443/8080, PID 9584) plus the We3D module source at
`/Users/arantir/workspace/projects/siemens-event/fin-we3d-module`.

No records were committed, no points written, no files uploaded, nothing
under `$FIN_HOME` was modified, and the server was not restarted. All HTTP
interaction with the live server was via GET requests (the FIN/SCRAM auth
handshake itself is fully GET-based per spec, so it was exercised live with
the supplied test credentials `arantir` / (redacted) against project `test`).
Beyond that, findings are file reads (`$FIN_HOME/etc`, `$FIN_HOME/doc`,
`$FIN_HOME/lib/fan/*.pod` contents) and open-source cross-reference: several
of FIN's pods (`web`, `wisp`, `hxApi`, core `hx`) are unmodified builds of the
open-source **Fantom** (`fantom-lang/fantom`) and **Haxall**
(`haxall/haxall`) projects — confirmed via each pod's `meta.props`
(`vcs.uri`, `pod.version`) — and matching tags (`v1.0.78`, `v3.1.5`) exist in
both repos, so exact source for those pods was pulled from GitHub at the
matching tag rather than guessed from a newer `main` branch.

---

## Q1. Can a browser session call axon `eval`?

**Answer:** Yes. `/api/{proj}/eval` (confirmed live as `/api/test/eval`) is
reached through the exact same session gateway as every other page in the
app (`user.authenticate(req,res)`), and a plain browser session cookie —
with no `Authorization` header at all — is sufficient to authenticate GET
calls to that same endpoint family. `eval` itself is **not** gated to
admin/su at the dispatch layer; only specific write primitives inside it
(`commit`, `hisWrite`, `pointWrite` at a level) enforce `user.isAdmin`.
Standard ops `read`/`hisRead` are reachable the same way and are GET-callable
(tagged `noSideEffects`); `watchSub`/`watchPoll`/`pointWrite`/`eval` require
POST but go through the identical auth gate.

**Evidence:**

1. **Live auth architecture probe.** `GET https://localhost/api/test/about`
   with no `Authorization` header returns `303 See Other` →
   `Location: /user/login` (the exact same redirect-to-login behavior as any
   protected UI page, e.g. hitting `/`). Adding
   `Authorization: HELLO username=<base64url>` to the same URL instead
   returns `401` with `WWW-Authenticate: scram handshakeToken=..., hash=SHA-256`.
   This proves the endpoint supports **both** the browser-redirect flow and
   the bearer/SCRAM flow on the same route, chosen by whether an
   `Authorization` header is present.

2. **Full live SCRAM-SHA-256 handshake succeeded** with the supplied test
   credentials (`arantir`, project `test`), implemented as a small Python
   script (`scram_client.py`, kept in the session scratchpad, not in this
   repo — no password written to any file) per
   `$FIN_HOME/doc/docHaystack/Auth.html`. The final `200 OK` included:
   ```
   Set-Cookie: skyarc-auth-8080=web-7c2Nk6C9...;Path=/;HttpOnly
   ```
   i.e. **successful API authentication sets the same session cookie used
   by the web UI.**

3. **Cookie-only same-origin call proven live.** Re-issuing
   `GET /api/test/about` with *only* `Cookie: skyarc-auth-8080=...` (no
   `Authorization` header at all — exactly what a browser `fetch()` from a
   same-origin page would send automatically) returned `200 OK` with a Zinc
   grid including `whoami,"arantir"`. This is the direct proof that a
   same-origin page riding the existing FIN session cookie can call the API
   without implementing SCRAM in JS.

4. **`read` (a standard Haystack REST op) reachable the same way.**
   `GET /api/test/read?filter=site` with only the cookie returned `200 OK`
   with real site records. `GET /api/test/eval?expr=1` with the same cookie
   returned `405 Method Not Allowed` — expected, since `eval` is not tagged
   `noSideEffects` (confirmed in
   `$FIN_HOME/doc/lib-hx/op~eval.html`, no `noSideEffects` marker, vs.
   `$FIN_HOME/doc/lib-ph/op~read.html` and `doc/lib-phIoT/op~hisRead.html`
   which do have it) — i.e. `eval`/`watchSub`/`watchPoll`/`pointWrite` must
   be called via POST, but through the identical cookie-authenticated
   endpoint.

5. **Source-level permission model** (`hxApi` pod is Haxall's open-source
   `HxApiWeb`/`HxApiOp`, tag `v3.1.5`, matches the installed pod version
   exactly):
   - `src/lib/hxApi/fan/HxApiWeb.fan`: `onService()` does
     `cx := rt.user.authenticate(req, res)` — the *same* call pattern used
     by `We3dModWeb.onPage`/`onUpload` (`sys.user.authenticate(req, res)`)
     — before any op-specific logic runs. No admin check at this layer.
   - `src/core/hx/fan/HxApiOp.fan`, class `HxEvalOp`:
     ```fantom
     internal class HxEvalOp : HxApiOp
     {
       override Grid onRequest(Grid req, HxContext cx)
       {
         if (req.isEmpty) throw Err("Request grid is empty")
         expr := (Str)req.first->expr
         return Etc.toGrid(cx.evalOrReadAll(expr))
       }
     }
     ```
     No `isAdmin`/`checkAdmin` call — any authenticated user can invoke it.
   - By contrast, in the same file: `HxCommitOp.onRequest` starts with
     `if (!cx.user.isAdmin) throw PermissionErr("Missing 'admin' permission: commit")`;
     `HxHisWriteOp` calls `cx.checkAdmin("hisWrite op")`; `HxPointWriteOp`
     calls `cx.checkAdmin("pointWrite op")` **only when a `level` is
     supplied** (reading current value with no level is open to any user).
     `HxReadOp`, `HxWatchSubOp`, `HxWatchPollOp`, `HxWatchUnsubOp`,
     `HxHisReadOp` have no admin check at all.
   - `HxContext.checkAdmin` (`src/core/hx/fan/HxContext.fan:64-68`):
     `if (!user.isAdmin) throw PermissionErr(...)`.
   - Folio-level backstop: `HxdContext.canWrite(rec)` =
     `user.isAdmin && canRead(rec)` (`src/core/hxd/fan/HxdContext.fan:130`),
     so even a raw `commit()` reached via `eval` would still be blocked for
     a non-admin user at the database layer, surfacing as a `PermissionErr`
     inside a `200 OK` error-grid response (per the generic Haystack error
     model, not an HTTP 403).

**Important caveat on confidence.** The live-tested account (`arantir`) turned
out to be an **admin** user — confirmed by a second live GET,
`GET /finWe3dModule/upload` (the We3D module's own admin-gated file-list
endpoint, which calls `user.isAdmin` in `We3dModWeb.auth(true)`), which
returned `200 OK` with the file list rather than `403`. So the live tests
prove the *transport/auth* story (cookie works, no header needed, standard
GET ops work) conclusively, but they cannot themselves prove a genuinely
**non-admin** user can call `eval`/`read` — that part rests on the
open-source `HxEvalOp`/`HxReadOp` code shown above, which has no admin gate.
There is also a layer of uncertainty because the URL actually observed live
is `/api/{proj}/{op}` (two path segments — project name then op), whereas
the exact `HxApiWeb.pathToOpName` we read only handles `/api/{op}` (one
segment) or a cluster-tunnel two-segment form. This strongly suggests FIN's
closed-source `finStackHost::FinAPIMod`/`FinAPIWeb` (doc only, no method
bodies available — see `$FIN_HOME/doc/finStackHost/FinAPIWeb.html`) adds an
outer per-project routing layer in front of the exact `HxApiWeb` logic shown
above, dispatching the remaining single segment into it. That outer layer
is closed-source and unverified directly, though its observed behavior
(redirect on no-header, SCRAM 401 on `Authorization: HELLO`, cookie accepted
with no header) matches `HxApiWeb`'s documented `authenticate()` call
exactly.

**Confidence:**
- Cookie-only, no-mixin, same-origin API access works for GET ops and the
  auth gateway is unified with the UI session: **Confirmed** (live-tested).
- `eval` itself has no admin gate at the op-dispatch layer, and only actual
  write primitives (`commit`, `hisWrite`, `pointWrite` at a level) enforce
  `isAdmin`: **Likely** (confirmed in matching-version open-source code;
  not independently live-tested against a real non-admin account, and the
  exact closed-source FIN project-routing wrapper around it is unverified).
- `read`/`hisRead`/`watchSub`/`watchPoll` reachable via the same
  cookie-authenticated endpoint, with `read`/`hisRead` GET-callable and the
  others POST-only: **Confirmed** for `read` (live-tested) /
  **Likely** for `hisRead`/`watchSub`/`watchPoll` (same code path, not
  individually live-tested to avoid POST).

---

## Q2. What Content-Type does `FileWeblet` serve `.wasm` with?

**Answer:** None. There is no `wasm` entry in FIN's extension→MIME registry,
and `FileWeblet`'s source shows that when the mapping is absent it **omits
the `Content-Type` header entirely** — it does not fall back to
`application/octet-stream` or anything else.

**Evidence:**

1. `$FIN_HOME/etc/sys/ext2mime.props` (70 lines, the file `sys::MimeType`
   loads via `MimeType.forExt`) has **no `wasm=...` line**. Full content
   inspected; nearest neighbors are `woff`/`woff2`/`ttf` (fonts) and
   `swf`/`zip`/`pod` (binary), none of which is `wasm`.
2. `$FIN_HOME/doc/sys/MimeType.html`, method `forExt`: "Map a case
   insensitive file extension to a MimeType. This mapping is configured via
   `etc/sys/ext2mime.props`. **If no mapping is available return null.**"
3. `web` pod is stock Fantom core (`vcs.uri=https://github.com/fantom-lang/fantom`,
   `pod.version=1.0.78.3105`, matching tag `v1.0.78`). Fetched
   `src/web/fan/FileWeblet.fan` at that exact tag, `onGet()`:
   ```fantom
   // MIME type
   mime := file.mimeType
   if (mime != null) res.headers["Content-Type"] = mime.toStr
   ```
   — confirms: `Content-Type` header is set **only if** a mapping exists;
   otherwise it is simply absent from the response.
4. Live confirmation of the general request path: `GET /finWe3dModule/pages/app.html`
   (an extension that *is* mapped, `html`) returned
   `Content-Type: text/html;charset=utf-8` as expected, showing the code
   path is live and working as read; no `.wasm` file exists yet under
   `var/we3d/pages/` to test directly (none was uploaded, per the read-only
   constraint).

**Confidence:** Confirmed (config file inspected directly; behavior on
missing mapping confirmed from exact-version upstream source, not just
inferred).

**Practical implication:** A page served from `/finWe3dModule/pages/...`
calling `WebAssembly.instantiateStreaming(fetch(...))` on a `.wasm` file
today would fail — browsers require an exact `Content-Type: application/wasm`
for streaming instantiation, and this response would carry **no**
Content-Type header at all, not even a generic binary one.

---

## Q3. Are there request/upload size limits?

**Answer:** No explicit size cap was found anywhere in FIN's config, in the
open-source `web`/`wisp` pods, or in `We3dModWeb.onUpload` itself. The one
real constraint found is a **10-second idle-read timeout** on the socket,
set once per connection before any request line is parsed — not a total
transfer-duration or byte-count cap.

**Evidence:**

1. `$FIN_HOME/etc/web/config.props` and `$FIN_HOME/etc/sys/config.props`:
   no `max*Size`/`maxUpload`/`maxRequest`/`maxContentLength`-style key of
   any kind present (both files read in full).
2. Recursive `grep` across all of `$FIN_HOME/etc` and `$FIN_HOME/doc` for
   `max.*(size|upload|request|body|content|post)` patterns: no hits.
3. `$FIN_HOME/doc/wisp/WispService.html` lists every configurable field
   (`addr`, `errMod`, `extraResHeaders`, `httpPort`, `httpsPort`,
   `maxThreads` (default 500, a *concurrency* cap, not a size cap),
   `sessionCookieName`, `sessionStore`, `socketConfig`) — no body-size
   field exists on this class at all.
4. `wisp` pod is also stock Fantom core (same repo/tag as above). Fetched
   `src/wisp/fan/WispActor.fan` and `WispReq.fan` at `v1.0.78`: no
   `max`/`limit`/size-cap logic anywhere in request parsing or body
   handling. The only relevant line:
   ```fantom
   // before we do anything set a tight receive timeout in case
   // the client fails to send us data in a timely fashion
   socket.options.receiveTimeout = 10sec
   ```
   set once at the start of `process(TcpSocket)`, before the request line
   is even parsed. This is a Java-socket-style `SO_TIMEOUT`: it fires only
   if a single blocking read produces *no* bytes for 10s — i.e. it's a
   stall/idle detector, not a cap on total request size or duration. A
   continuously-streamed 62 MB or 120 MB transfer at any sustained
   throughput would not trip it; a client that pauses mid-upload for more
   than 10s without sending any bytes would.
5. `We3dModWeb.onUpload` (`fan/We3dModWeb.fan:57-67`) streams the request
   body straight to disk with no size check and no in-memory buffering:
   ```fantom
   out := file.out
   try req.in.pipe(out); finally out.close
   ```
   — consistent with "no application-level cap," and also good news
   memory-wise (a 120 MB upload would not be buffered fully in the JVM
   heap).
6. **Caveat — actual transport is Jetty, not bare Wisp.** The live
   `Server` response header on every request was
   `Server: Jetty(9.4.49.v20220914)`, and `$FIN_HOME/lib/java/ext/` contains
   `jetty-server`, `jetty-http`, `jetty-io`, `jetty-util`, etc.
   (v9.4.49.v20220914). `doc/finStackHost/ReverseProxyServer.html` and
   `ReverseProxyCertAndKeyImporter.html` (closed source, doc-only) suggest
   finStackHost wires its own Jetty-based server rather than using the
   plain `wisp::WispService` directly for the production listeners.
   No `jetty.xml`/webdefault-style config file exists anywhere under
   `$FIN_HOME` (searched fully), so any Jetty-side limits are hardcoded in
   the closed-source `finStackHost` pod and were not directly readable.
   For reference, stock Jetty 9.4 has no default hard cap on arbitrary
   request/response body size at the connector level (only a default max
   *header* size of 8 KB, and a default max *form* content size of ~200 KB
   that applies only to `application/x-www-form-urlencoded`/multipart
   parsing via `getParameter()` — not to a raw streamed PUT body read via
   `req.in`, which is how `onUpload` reads it).

**Confidence:** Likely — no cap found across every config surface and
matching-version open-source code checked; the one gap is that the actual
production listener is Jetty-backed and Jetty's own embedding in
`finStackHost` is closed-source, so an undiscovered Jetty-level limit
cannot be fully ruled out. Nothing observed suggests one exists.

---

## Q4. What cache headers does the page route send?

**Answer:** Both. `We3dModWeb.onPage` sets `Cache-Control: no-cache`
unconditionally, and `FileWeblet` (called right after) additionally always
sets `ETag` and `Last-Modified`, and honors `If-None-Match`/
`If-Modified-Since` to return a bodyless `304`. `no-cache` (unlike
`no-store`) means the browser *is* allowed to keep a cached copy but must
revalidate before using it — and revalidation is cheap here because the
validators are always present. This was live-confirmed end-to-end, not just
read from source.

**Evidence:**

1. `We3dModWeb.onPage` (`fan/We3dModWeb.fan:48-55`):
   ```fantom
   res.headers["Cache-Control"] = "no-cache"
   FileWeblet(file).onService
   ```
2. `$FIN_HOME/doc/web/FileWeblet.html`: "Current implementation supports
   ETags and Modification time for cache validation. It does not specify
   any cache control directives." — i.e. FileWeblet never overrides the
   `Cache-Control` header `We3dModWeb` already set; it only *adds*
   `ETag`/`Last-Modified` on top.
3. Exact source, `src/web/fan/FileWeblet.fan` at tag `v1.0.78` (matches
   installed `web` pod version `1.0.78.3105`), `onGet()`:
   ```fantom
   // set identity headers
   res.headers["ETag"] = etag
   res.headers["Last-Modified"] = modified.toHttpStr
   ...
   // check if we can return a 304 not modified
   if (checkNotModified) return
   ```
   and `doCheckNotModified` implements both `If-None-Match` (exact or `*`
   match) and `If-Modified-Since` comparison, setting `res.statusCode = 304`
   and returning early (no body) on a match.
4. **Live confirmation**, `GET /finWe3dModule/pages/app.html` with a valid
   session cookie:
   ```
   HTTP/1.1 200 OK
   Last-Modified: Sun, 19 Jul 2026 09:54:55 GMT
   ETag: "38e-ba05b76777f1d00"
   Cache-Control: no-cache
   Content-Length: 910
   ```
   Then repeating the same request with
   `If-None-Match: "38e-ba05b76777f1d00"`:
   ```
   HTTP/1.1 304 Not Modified
   Last-Modified: Sun, 19 Jul 2026 09:54:55 GMT
   ETag: "38e-ba05b76777f1d00"
   Cache-Control: no-cache
   ```
   — no body, confirming revalidation round-trips avoid re-downloading the
   payload.

**Confidence:** Confirmed (source at exact matching version + live
end-to-end 304 test against the real route).

---

## Implications

None of the four findings force abandoning the "serve the built app
same-origin under `/finWe3dModule/pages/...` and call FIN's API with the
session cookie" plan. One finding **does** force a small design/config
change before the We3D player will actually work:

- **Q2 forces a change.** `.wasm` is unmapped in
  `etc/sys/ext2mime.props`, and `FileWeblet` sends **no** `Content-Type`
  header at all for unmapped extensions (not even a generic fallback).
  `WebAssembly.instantiateStreaming()` requires an exact
  `application/wasm` Content-Type and will throw otherwise. Two ways to fix,
  neither requiring new Fantom infra:
  1. Add `wasm=application/wasm` to `$FIN_HOME/etc/sys/ext2mime.props`
     (a config change outside this frontend repo, needs FIN-admin/ops
     buy-in and applies host-wide), or
  2. Have `We3dModWeb.onPage` special-case `.wasm` and set
     `Content-Type: application/wasm` explicitly before calling
     `FileWeblet(file).onService` (a one-line change local to
     `fin-we3d-module`), or
  3. Client-side workaround: fall back to
     `WebAssembly.instantiate(await (await fetch(url)).arrayBuffer(), imports)`
     instead of `instantiateStreaming` — works with any/no Content-Type,
     but loses streaming-compile performance, which matters more given the
     WASM binary is large.

- **Q1 is the headline confirmation the plan needed**, and it holds up: no
  new Fantom code is required just to let a same-origin page call `eval`/
  `read`/etc. with the existing session cookie. The one nuance to design
  around (not a blocker): the browser session used to call `eval` must
  belong to a user with **admin** rights on the project if the app needs to
  actually *write* the config record via `commit`/`pointWrite` — read-only
  operations (searching/reading points, reading config) work for any
  authenticated user, but writes will throw `PermissionErr` for a
  non-admin session. Worth confirming with whoever provisions end-user FIN
  accounts for the BMS app what role those accounts will have.

- **Q3 and Q4 are non-blocking.** No evidence of a size ceiling under the
  62 MB/120 MB payloads (Q3, Likely), and cache revalidation is already
  cheap via ETag/Last-Modified despite the unconditional `no-cache` (Q4,
  Confirmed) — no code changes needed for either.
