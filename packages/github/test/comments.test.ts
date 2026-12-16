import { describe, expect, it } from "vitest";
import { listNewComments } from "../src/index.js";

const SHOP = { owner: "acme", name: "shop" };
const CURSOR = { afterId: 100, since: "2026-11-14T12:00:00Z" };
const URL_FOR_CURSOR = "https://api.github.com/repos/acme/shop/issues/7/comments?since=2026-11-14T12%3A00%3A00Z&per_page=100";

/** A comment as GitHub lists it (much shortened). */
const comment = (id: number, createdAt: string, body = `comment ${id}`, login: string | null = "dana") => ({
  id,
  body,
  user: login === null ? null : { login },
  created_at: createdAt,
});

/** A stand-in for fetch that records URLs and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, urls };
}

describe("listNewComments", () => {
  it("asks for comments since the cursor, and returns only new ones, oldest first", async () => {
    const { fetchImpl, urls } = fakeFetch(200, [
      comment(103, "2026-11-14T12:05:00Z", "/wright status"),
      comment(42, "2026-11-01T09:00:00Z", "an old comment, edited after the cursor"),
      comment(100, "2026-11-14T12:00:00Z", "the comment already handled"),
      comment(101, "2026-11-14T12:01:00Z", "first new one", null),
    ]);

    expect(await listNewComments("token", SHOP, 7, CURSOR, fetchImpl)).toEqual({
      ok: true,
      value: [
        { id: 101, author: "ghost", body: "first new one", createdAt: "2026-11-14T12:01:00Z" },
        { id: 103, author: "dana", body: "/wright status", createdAt: "2026-11-14T12:05:00Z" },
      ],
    });
    expect(urls).toEqual([URL_FOR_CURSOR]);
  });

  it("reads past a full page, so a command on the next one is not missed", async () => {
    const full = Array.from({ length: 100 }, (_, index) => comment(200 + index, "2026-11-14T12:30:00Z"));
    const urls: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      urls.push(String(input));
      const second = new URL(String(input)).searchParams.get("page") === "2";
      return new Response(JSON.stringify(second ? [comment(300, "2026-11-14T12:40:00Z", "/wright stop")] : full), { status: 200 });
    };
    const listed = await listNewComments("token", SHOP, 7, CURSOR, fetchImpl);
    expect(listed.ok && listed.value.at(-1)).toEqual({ id: 300, author: "dana", body: "/wright stop", createdAt: "2026-11-14T12:40:00Z" });
    expect(listed.ok && listed.value).toHaveLength(101);
    expect(urls).toEqual([URL_FOR_CURSOR, `${URL_FOR_CURSOR}&page=2`]);
  });

  it.each([
    ["another status", 404, { message: "Not Found" }],
    ["an answer that is not a list of comments", 200, { message: "hello" }],
  ])("refuses %s", async (_description, status, body) => {
    const { fetchImpl } = fakeFetch(status, body);
    expect(await listNewComments("token", SHOP, 7, CURSOR, fetchImpl)).toMatchObject({ ok: false });
  });
});
