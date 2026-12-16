import { describe, expect, it } from "vitest";
import { getRepoInstallation } from "../src/index.js";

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

describe("getRepoInstallation", () => {
  it("asks for the repository's installation with the App JWT", async () => {
    const { fetchImpl, calls } = fakeFetch(200, { id: 4242, account: { login: "acme" }, app_id: 123456 });

    expect(await getRepoInstallation("jwt-for-tests", SHOP, fetchImpl)).toEqual({
      ok: true,
      value: { id: 4242, account: "acme" },
    });
    expect(calls[0]?.url).toBe("https://api.github.com/repos/acme/shop/installation");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer jwt-for-tests");
  });

  it("says when the App is not installed there", async () => {
    const { fetchImpl } = fakeFetch(404, { message: "Not Found" });
    expect(await getRepoInstallation("jwt-for-tests", SHOP, fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("not installed on acme/shop"),
    });
  });

  it.each([
    ["another status", 500, { id: 4242, account: { login: "acme" } }],
    ["an answer that is not an installation", 200, { message: "hello" }],
  ])("refuses %s", async (_description, status, body) => {
    const { fetchImpl } = fakeFetch(status, body);
    expect(await getRepoInstallation("jwt-for-tests", SHOP, fetchImpl)).toMatchObject({ ok: false });
  });
});
