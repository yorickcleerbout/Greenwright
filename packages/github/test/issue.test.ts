import { describe, expect, it } from "vitest";
import { getIssue } from "../src/index.js";

/** A stand-in for fetch that records every request and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

const SHOP = { owner: "acme", name: "shop" };
const ISSUE = {
  number: 7,
  title: "Login button does nothing",
  body: "Clicking Login on /signin does nothing in Firefox 140.",
  html_url: "https://github.com/acme/shop/issues/7",
  user: { login: "dana" },
};

describe("getIssue", () => {
  it("reads one issue, with the token", async () => {
    const { fetchImpl, calls } = fakeFetch(200, ISSUE);

    expect(await getIssue("token-for-tests", SHOP, 7, fetchImpl)).toEqual({
      ok: true,
      value: { number: 7, title: ISSUE.title, body: ISSUE.body, author: "dana", url: ISSUE.html_url },
    });
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/shop/issues/7");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer token-for-tests");
  });

  it("reads an issue without a body, and one whose author's account was deleted", async () => {
    const { fetchImpl } = fakeFetch(200, { ...ISSUE, body: null, user: null });
    expect(await getIssue("token-for-tests", SHOP, 7, fetchImpl)).toMatchObject({ ok: true, value: { body: "", author: "ghost" } });
  });

  it("refuses a pull request: intake judges issues", async () => {
    const { fetchImpl } = fakeFetch(200, { ...ISSUE, pull_request: {} });
    expect(await getIssue("token-for-tests", SHOP, 7, fetchImpl)).toEqual({ ok: false, error: "acme/shop#7 is a pull request, not an issue" });
  });

  it("reports an issue GitHub does not show", async () => {
    const { fetchImpl } = fakeFetch(404, { message: "Not Found" });
    expect(await getIssue("token-for-tests", SHOP, 7, fetchImpl)).toEqual({ ok: false, error: "GitHub answered the request for acme/shop#7 with HTTP 404" });
  });

  it("reports an answer that is not an issue", async () => {
    const { fetchImpl } = fakeFetch(200, { number: "seven" });
    expect(await getIssue("token-for-tests", SHOP, 7, fetchImpl)).toEqual({ ok: false, error: "GitHub's answer for acme/shop#7 was not an issue" });
  });
});
