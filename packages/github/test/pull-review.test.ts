import { describe, expect, it } from "vitest";
import { postPullReview } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const API = "https://api.github.com/repos/acme/shop";
const HEAD = "c".repeat(40);

/** A fake GitHub that answers "METHOD url" from a table, and records each request and its body. */
function fakeGitHub(routes: Record<string, { status: number; body?: unknown }>) {
  const requests: { call: string; body: unknown }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    requests.push({ call, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
    const route = routes[call] ?? { status: 404, body: { message: "Not Found" } };
    return new Response(JSON.stringify(route.body ?? null), { status: route.status });
  };
  return { fetchImpl, requests };
}

const REVIEW = {
  pull: 31,
  commitId: HEAD,
  body: "**correctness**: changes requested.",
  comments: [{ path: "src/discount.js", line: 12, body: "Rounds down." }],
};

describe("postPullReview", () => {
  it("posts one review of type comment, its inline comments on the head's side of the diff", async () => {
    const github = fakeGitHub({ [`POST ${API}/pulls/31/reviews`]: { status: 200, body: { id: 901 } } });
    expect(await postPullReview("token", SHOP, REVIEW, github.fetchImpl)).toEqual({ ok: true, value: { id: 901 } });
    expect(github.requests).toEqual([
      {
        call: `POST ${API}/pulls/31/reviews`,
        body: {
          commit_id: HEAD,
          event: "COMMENT",
          body: "**correctness**: changes requested.",
          comments: [{ path: "src/discount.js", line: 12, side: "RIGHT", body: "Rounds down." }],
        },
      },
    ]);
  });

  it("refuses HTML comments, which could fake a marker, and says when GitHub refuses", async () => {
    const github = fakeGitHub({
      [`POST ${API}/pulls/31/reviews`]: { status: 422, body: { message: "Validation Failed", errors: ["Line could not be resolved"] } },
    });
    expect(await postPullReview("token", SHOP, { ...REVIEW, comments: [{ path: "src/x.js", line: 1, body: "<!-- x -->" }] }, github.fetchImpl)).toEqual({
      ok: false,
      error: "a review Greenwright writes may not contain HTML comments",
    });
    expect(await postPullReview("token", SHOP, { ...REVIEW, body: "x --!> y" }, github.fetchImpl)).toEqual({
      ok: false,
      error: "a review Greenwright writes may not contain HTML comments",
    });
    expect(await postPullReview("token", SHOP, REVIEW, github.fetchImpl)).toEqual({
      ok: false,
      error: "GitHub refused the review of pull request #31 (HTTP 422)",
    });
  });
});
