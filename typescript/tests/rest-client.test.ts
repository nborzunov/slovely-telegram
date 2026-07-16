import { describe, expect, it, vi } from "vitest";

import { RestClient, RestClientError } from "../src/rest-client.js";

describe("RestClient", () => {
  it("adds service authorization and decodes JSON", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const client = new RestClient("http://rest.test", "service-token", fetchMock);
    await expect(client.request("GET", "/health")).resolves.toEqual({ ok: true });
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer service-token");
  });

  it("normalizes failed responses", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ detail: "no" }), { status: 403 }));
    const client = new RestClient("http://rest.test", "token", fetchMock);
    await expect(client.request("GET", "/health")).rejects.toBeInstanceOf(RestClientError);
  });
});
