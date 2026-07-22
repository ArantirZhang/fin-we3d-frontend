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

  test("forwards method and body for a PATCH", async () => {
    let seenMethod = "";
    let seenBody = "";
    const stub = async (_input: string | URL | Request, init?: RequestInit) => {
      seenMethod = init?.method ?? "GET";
      seenBody = typeof init?.body === "string" ? init.body : await new Response(init?.body).text();
      return new Response(null, { status: 200 });
    };
    await proxyWestack(
      new Request("http://app/westack/api/entities/e1", {
        method: "PATCH",
        body: JSON.stringify({ properties: { bindings: "[]" } }),
        headers: { "content-type": "application/json" },
      }),
      ENV,
      stub,
    );
    expect(seenMethod).toBe("PATCH");
    expect(JSON.parse(seenBody)).toEqual({ properties: { bindings: "[]" } });
  });
});
