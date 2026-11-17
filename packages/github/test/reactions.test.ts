import { describe, expect, it } from "vitest";
import { reactToComment } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };

/** A stand-in for fetch that records each request and answers with `status`. */
function fakeFetch(status: number) {
  const requests: { url: string; method: string | undefined; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ id: 1, content: "+1" }), { status });
  };
  return { fetchImpl, requests };
}

describe("reactToComment", () => {
  it("adds the reaction to the comment", async () => {
    const { fetchImpl, requests } = fakeFetch(201);
    expect(await reactToComment("token", SHOP, 2001, "+1", fetchImpl)).toEqual({ ok: true, value: undefined });
    expect(requests).toEqual([
      { url: "https://api.github.com/repos/acme/shop/issues/comments/2001/reactions", method: "POST", body: { content: "+1" } },
    ]);
  });

  it("accepts a reaction that was already there", async () => {
    const { fetchImpl } = fakeFetch(200);
    expect(await reactToComment("token", SHOP, 2001, "-1", fetchImpl)).toEqual({ ok: true, value: undefined });
  });

  it("reports GitHub's refusal", async () => {
    const { fetchImpl } = fakeFetch(403);
    expect(await reactToComment("token", SHOP, 2001, "confused", fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("HTTP 403"),
    });
  });

  it("refuses an id that is not a comment id, without calling GitHub", async () => {
    const { fetchImpl, requests } = fakeFetch(201);
    expect(await reactToComment("token", SHOP, 0, "+1", fetchImpl)).toMatchObject({ ok: false });
    expect(requests).toEqual([]);
  });
});