import { describe, expect, it } from "vitest";
import { callGitHub } from "../src/index.js";

/**
 * A stand-in for fetch that records every request and answers with `status`,
 * `body` (null for answers without one, like 304) and response `headers`.
 */
function fakeFetch(status: number, body: string | null, headers: Record<string, string> = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(body, { status, headers });
  };
  return { fetchImpl, calls };
}

describe("callGitHub", () => {
  it("sends GitHub's headers, the token as a Bearer token, and the answer back", async () => {
    const { fetchImpl, calls } = fakeFetch(200, '{"slug":"greenwright-acme"}');

    expect(await callGitHub(fetchImpl, { method: "GET", path: "/app", token: "jwt-for-tests" })).toEqual({
      ok: true,
      value: { status: 200, body: { slug: "greenwright-acme" } },
    });

    expect(calls[0]?.url).toBe("https://api.github.com/app");
    expect(calls[0]?.init?.method).toBe("GET");
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer jwt-for-tests");
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("x-github-api-version")).toBe("2022-11-28");
    expect(headers.get("user-agent")).toBe("greenwright");
  });

  it("sends no Authorization header without a token", async () => {
    const { fetchImpl, calls } = fakeFetch(201, "{}");
    await callGitHub(fetchImpl, { method: "POST", path: "/app-manifests/abc123/conversions" });
    expect(new Headers(calls[0]?.init?.headers).has("authorization")).toBe(false);
  });

  it("sends a body as JSON", async () => {
    const { fetchImpl, calls } = fakeFetch(201, "{}");
    await callGitHub(fetchImpl, { method: "POST", path: "/app/installations/1/access_tokens", token: "t", body: { a: 1 } });
    expect(calls[0]?.init?.body).toBe('{"a":1}');
    expect(new Headers(calls[0]?.init?.headers).get("content-type")).toBe("application/json");
  });
  
  it.each([
    ["no leading slash", "app"],
    ["a parent segment", "/repos/acme/../../user"],
    ["a dot segment", "/repos/./acme"],
    ["a double slash", "//evil.example/app"],
    ["a query", "/app?per_page=1"],
    ["an encoded character", "/repos/acme%2Fshop"],
    ["a space", "/repos/ac me"],
    ["nothing at all", ""],
  ])("refuses a path with %s, without calling GitHub", async (_description, path) => {
    const { fetchImpl, calls } = fakeFetch(200, "{}");
    expect(await callGitHub(fetchImpl, { method: "GET", path })).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  it("returns the status of an answer that is not JSON, without throwing", async () => {
    const { fetchImpl } = fakeFetch(502, "<html>Bad gateway</html>");
    await expect(callGitHub(fetchImpl, { method: "GET", path: "/app" })).resolves.toEqual({
      ok: true,
      value: { status: 502, body: undefined },
    });
  });

  it("reports a network failure instead of throwing, without the token", async () => {
    const failing: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    const result = callGitHub(failing, { method: "GET", path: "/app", token: "secret-token-for-tests" });
    await expect(result).resolves.toEqual({ ok: false, error: "could not reach GitHub: fetch failed" });
  });

  
  it("adds query parameters, encoded so that no value can add another", async () => {
    const { fetchImpl, calls } = fakeFetch(200, "[]");
    await callGitHub(fetchImpl, {
      method: "GET",
      path: "/repos/acme/shop/issues",
      token: "t",
      query: { labels: "wright", state: "open", note: "a&b=c d" },
    });
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/shop/issues?labels=wright&state=open&note=a%26b%3Dc+d");
  });

  
  it("sends an ETag from an earlier answer, and returns the new one", async () => {
    const { fetchImpl, calls } = fakeFetch(200, "[]", { etag: '"new-etag"' });
    const result = await callGitHub(fetchImpl, { method: "GET", path: "/app", token: "t", ifNoneMatch: '"old-etag"' });

    expect(new Headers(calls[0]?.init?.headers).get("if-none-match")).toBe('"old-etag"');
    expect(result).toEqual({ ok: true, value: { status: 200, body: [], etag: '"new-etag"' } });
  });

  it("returns a 304 Not Modified, which has no body", async () => {
    const { fetchImpl } = fakeFetch(304, null, { etag: '"same-etag"' });
    await expect(callGitHub(fetchImpl, { method: "GET", path: "/app", token: "t", ifNoneMatch: '"same-etag"' })).resolves.toEqual({
      ok: true,
      value: { status: 304, body: undefined, etag: '"same-etag"' },
    });
  });
});