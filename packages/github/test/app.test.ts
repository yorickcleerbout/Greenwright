import { describe, expect, it } from "vitest";
import { getApp } from "../src/index.js";

/** Part of what GitHub answers to GET /app. */
const APP = {
  id: 123456,
  slug: "greenwright-yorick",
  name: "Greenwright (yorick)",
  html_url: "https://github.com/apps/greenwright-yorick",
  owner: { login: "yorick" },
  installations_count: 0,
  permissions: { contents: "write" },
};

/** A stand-in for fetch that records every request and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

describe("getApp", () => {
  it("asks GET /app with the JWT, and returns the App", async () => {
    const { fetchImpl, calls } = fakeFetch(200, APP);

    expect(await getApp("jwt-for-tests", fetchImpl)).toEqual({
      ok: true,
      value: {
        id: 123456,
        slug: "greenwright-yorick",
        name: "Greenwright (yorick)",
        html_url: "https://github.com/apps/greenwright-yorick",
        owner: { login: "yorick" },
        installations_count: 0,
      },
    });
    expect(calls[0]?.url).toBe("https://api.github.com/app");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer jwt-for-tests");
  });

  it("explains what to check when GitHub refuses the credentials", async () => {
    const { fetchImpl } = fakeFetch(401, { message: "A JSON web token could not be decoded" });
    expect(await getApp("jwt-for-tests", fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("clock"),
    });
  });

  it.each([
    ["another status", 500, APP],
    ["an answer that is not an App", 200, { message: "hello" }],
  ])("refuses %s", async (_description, status, body) => {
    const { fetchImpl } = fakeFetch(status, body);
    expect(await getApp("jwt-for-tests", fetchImpl)).toMatchObject({ ok: false });
  });

    it("says when GitHub knows no App with that ID", async () => {
    const { fetchImpl } = fakeFetch(404, { message: "Integration not found" });
    expect(await getApp("jwt-for-tests", fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("github.app_id"),
    });
  });
});