import { describe, expect, it } from "vitest";
import { listLabelledIssues } from "../src/index.js";

/** A stand-in for fetch that records every request and answers with `status`, `body` and `headers`. */
function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(body === null ? null : JSON.stringify(body), { status, headers });
  };
  return { fetchImpl, calls };
}

const SHOP = { owner: "acme", name: "shop" };

/** Part of what GitHub returns for an issue, and for a pull request (which the issue list includes). */
const ISSUE = { number: 7, title: "Add a discount code field", html_url: "https://github.com/acme/shop/issues/7", user: { login: "dana" } };
const PULL = { number: 8, title: "Fix typo", html_url: "https://github.com/acme/shop/pull/8", user: { login: "eli" }, pull_request: {} };

describe("listLabelledIssues", () => {
  it("asks for open issues with the label, oldest first, with the token", async () => {
    const { fetchImpl, calls } = fakeFetch(200, []);
    await listLabelledIssues("token-for-tests", SHOP, "wright", undefined, fetchImpl);

    expect(calls[0]?.url).toBe(
      "https://api.github.com/repos/acme/shop/issues?labels=wright&state=open&sort=created&direction=asc&per_page=100",
    );
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer token-for-tests");
  });

  it("returns the issues and the ETag, leaving out pull requests", async () => {
    const { fetchImpl } = fakeFetch(200, [ISSUE, PULL], { etag: '"etag-1"' });
    expect(await listLabelledIssues("token-for-tests", SHOP, "wright", undefined, fetchImpl)).toEqual({
      ok: true,
      value: {
        changed: true,
        issues: [{ number: 7, title: "Add a discount code field", url: "https://github.com/acme/shop/issues/7", author: "dana" }],
        etag: '"etag-1"',
      },
    });
  });

  it("lists every labelled issue, past the first 100, with the first page's ETag", async () => {
    const issue = (number: number) => ({ ...ISSUE, number, html_url: `https://github.com/acme/shop/issues/${number}` });
    const fetchImpl: typeof fetch = async (input) => {
      const second = new URL(String(input)).searchParams.get("page") === "2";
      const body = second ? [issue(101), issue(102)] : Array.from({ length: 100 }, (_, index) => issue(index + 1));
      return new Response(JSON.stringify(body), { status: 200, headers: { etag: second ? '"etag-2"' : '"etag-1"' } });
    };
    const listed = await listLabelledIssues("token-for-tests", SHOP, "wright", undefined, fetchImpl);
    expect(listed.ok && listed.value.changed && listed.value.issues.map((found) => found.number)).toEqual(Array.from({ length: 102 }, (_, index) => index + 1));
    expect(listed.ok && listed.value.changed && listed.value.etag).toBe('"etag-1"');
  });

  it("sends the previous ETag, and reports 'unchanged' on 304", async () => {
    const { fetchImpl, calls } = fakeFetch(304, null, { etag: '"etag-1"' });
    expect(await listLabelledIssues("token-for-tests", SHOP, "wright", '"etag-1"', fetchImpl)).toEqual({
      ok: true,
      value: { changed: false },
    });
    expect(new Headers(calls[0]?.init?.headers).get("if-none-match")).toBe('"etag-1"');
  });

  it.each([
    ["an empty label", ""],
    ["a label with a comma, which GitHub would read as two labels", "wright,bug"],
    ["a label longer than GitHub allows", "x".repeat(51)],
  ])("refuses %s, without calling GitHub", async (_description, label) => {
    const { fetchImpl, calls } = fakeFetch(200, []);
    expect(await listLabelledIssues("token-for-tests", SHOP, label, undefined, fetchImpl)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["another status", 404, { message: "Not Found" }],
    ["an answer that is not a list of issues", 200, { message: "hello" }],
  ])("refuses %s", async (_description, status, body) => {
    const { fetchImpl } = fakeFetch(status, body);
    expect(await listLabelledIssues("token-for-tests", SHOP, "wright", undefined, fetchImpl)).toMatchObject({ ok: false });
  });
});