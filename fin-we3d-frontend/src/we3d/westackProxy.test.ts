import { describe, expect, test } from "bun:test";

import { proxyWestack } from "./westackProxy";

const ENV = { url: "http://westack.test", token: "wat_abc" };

describe("proxyWestack", () => {
  test("returns null for a path outside /westack/api/ so the caller falls through", async () => {
    const res = await proxyWestack(new Request("http://app/niLang/x.js"), ENV);
    expect(res).toBeNull();
  });

  test("503s when the token is unset rather than proxying unauthenticated", async () => {
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities"),
      { url: ENV.url, token: undefined },
    );
    expect(res?.status).toBe(503);
  });

  test("forwards to the westack base URL with the bearer token injected", async () => {
    let seenUrl = "";
    let seenAuth = "";
    const stub = async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input);
      seenAuth = new Headers(init?.headers).get("authorization") ?? "";
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities?marker=site"),
      ENV,
      stub,
    );
    expect(seenUrl).toBe("http://westack.test/api/entities?marker=site");
    expect(seenAuth).toBe("Bearer wat_abc");
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({ items: [] });
  });

  test("forwards method and body for a PUT", async () => {
    let seenMethod = "";
    let seenBody = "";
    const stub = async (_input: string | URL | Request, init?: RequestInit) => {
      seenMethod = init?.method ?? "GET";
      seenBody = typeof init?.body === "string" ? init.body : await new Response(init?.body).text();
      return new Response(null, { status: 200 });
    };
    await proxyWestack(
      new Request("http://app/westack/api/entities/e1", {
        method: "PUT",
        body: JSON.stringify({ properties: { bindings: "[]" } }),
        headers: { "content-type": "application/json" },
      }),
      ENV,
      stub,
    );
    expect(seenMethod).toBe("PUT");
    expect(JSON.parse(seenBody)).toEqual({ properties: { bindings: "[]" } });
  });

  test("405s on a method outside the GET/POST/PUT allowlist and never calls fetchImpl", async () => {
    let calls = 0;
    const stub = async (_input: string | URL | Request, _init?: RequestInit) => {
      calls += 1;
      return new Response(null, { status: 200 });
    };
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities/x", { method: "DELETE" }),
      ENV,
      stub,
    );
    expect(res?.status).toBe(405);
    expect(calls).toBe(0);
  });

  test("502s instead of throwing when the upstream is unreachable", async () => {
    const stub = async () => {
      throw new Error("connect ECONNREFUSED");
    };
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities"),
      ENV,
      stub,
    );
    expect(res?.status).toBe(502);
    expect(await res?.text()).toBe("westack proxy: upstream unreachable");
  });

  test("504s when the upstream fetch aborts with a TimeoutError", async () => {
    const stub = async () => {
      const err = new Error("The operation timed out.");
      err.name = "TimeoutError";
      throw err;
    };
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities"),
      ENV,
      stub,
    );
    expect(res?.status).toBe(504);
    expect(await res?.text()).toBe("westack proxy: upstream timed out");
  });

  test("passes through a non-2xx upstream status and body unchanged", async () => {
    const stub = async () =>
      new Response("not found", { status: 404 });
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities/missing"),
      ENV,
      stub,
    );
    expect(res?.status).toBe(404);
    expect(await res?.text()).toBe("not found");
  });

  test("drops hop-by-hop headers like set-cookie while keeping content-type", async () => {
    const stub = async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "set-cookie": "session=abc; HttpOnly",
        },
      });
    const res = await proxyWestack(
      new Request("http://app/westack/api/entities"),
      ENV,
      stub,
    );
    expect(res?.headers.get("content-type")).toBe("application/json");
    expect(res?.headers.get("set-cookie")).toBeNull();
  });
});
