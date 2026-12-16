import { describe, expect, it } from "vitest";
import { MAX_PAGES, PER_PAGE, readPages } from "../src/index.js";

/** A list of `total` numbered items, served as GitHub does: `per_page` and `page` in the query. */
function listOf(total: number, status = 200) {
  const asked: { page: string | null; perPage: string | null; ifNoneMatch: string | null }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const page = Number(url.searchParams.get("page") ?? "1");
    const perPage = Number(url.searchParams.get("per_page") ?? "30");
    asked.push({ page: url.searchParams.get("page"), perPage: url.searchParams.get("per_page"), ifNoneMatch: new Headers(init?.headers).get("if-none-match") });
    const items = Array.from({ length: total }, (_, index) => index + 1).slice((page - 1) * perPage, page * perPage);
    return new Response(status === 304 ? null : JSON.stringify(items), { status, headers: { etag: `"page-${page}"` } });
  };
  return { fetchImpl, asked };
}
const REQUEST = { method: "GET" as const, path: "/repos/acme/shop/issues/7/comments", token: "t", query: { since: "2026-12-01T00:00:00Z" } };

describe("readPages", () => {
  it("reads 100 items a page until a page is not full, keeping the request's own query and the first page's ETag", async () => {
    expect([PER_PAGE, MAX_PAGES]).toEqual([100, 10]);
    const list = listOf(250);
    const read = await readPages(list.fetchImpl, REQUEST);
    expect(read).toEqual({ ok: true, value: { status: 200, items: Array.from({ length: 250 }, (_, index) => index + 1), etag: '"page-1"' } });
    // The first page without a page number, as GitHub's default: the same request as before paging.
    expect(list.asked.map((ask) => [ask.page, ask.perPage])).toEqual([
      [null, "100"],
      ["2", "100"],
      ["3", "100"],
    ]);
  });

  it("reads one more page after a full last one, to be sure it was the last", async () => {
    const list = listOf(200);
    const read = await readPages(list.fetchImpl, REQUEST);
    expect(read.ok && read.value.items).toHaveLength(200);
    expect(list.asked).toHaveLength(3);
  });

  it("asks the first page only with the ETag, and stops at an unchanged answer", async () => {
    const unchanged = listOf(250, 304);
    const read = await readPages(unchanged.fetchImpl, { ...REQUEST, ifNoneMatch: '"page-1"' });
    expect(read).toEqual({ ok: true, value: { status: 304, items: [], etag: '"page-1"' } });
    expect(unchanged.asked.map((ask) => ask.ifNoneMatch)).toEqual(['"page-1"']);
    const changed = listOf(150);
    await readPages(changed.fetchImpl, { ...REQUEST, ifNoneMatch: '"old"' });
    expect(changed.asked.map((ask) => ask.ifNoneMatch)).toEqual(['"old"', null]);
  });

  it("gives the status of a page GitHub refused, with what it read before", async () => {
    const refused = listOf(250, 403);
    expect(await readPages(refused.fetchImpl, REQUEST)).toEqual({ ok: true, value: { status: 403, items: [], etag: '"page-1"' } });
  });

  it("refuses a list longer than ten pages rather than read a part of it as the whole", async () => {
    const huge = listOf(1001);
    expect(await readPages(huge.fetchImpl, REQUEST)).toEqual({
      ok: false,
      error: "GitHub's list at /repos/acme/shop/issues/7/comments has more than 1000 items",
    });
    expect(huge.asked).toHaveLength(MAX_PAGES);
  });

  it("refuses a page that is not a list", async () => {
    const odd: typeof fetch = async () => new Response(JSON.stringify({ message: "hi" }), { status: 200 });
    expect(await readPages(odd, REQUEST)).toEqual({ ok: false, error: "GitHub's answer at /repos/acme/shop/issues/7/comments was not a list" });
  });
});
