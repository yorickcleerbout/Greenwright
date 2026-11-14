import { describe, expect, it } from "vitest";
import { callGitHub } from "../src/index.js";

/** A stand-in for fetch that records every request and answers with `status` and `body`. */
function fakeFetch(status: number, body: string) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(body, { status });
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
});