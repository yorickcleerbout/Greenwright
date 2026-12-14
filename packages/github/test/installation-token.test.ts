import { describe, expect, it } from "vitest";
import { createInstallationToken, type TokenPermissions } from "../src/index.js";

/** A stand-in for fetch that records every request and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

const INSTALLATION = { id: 4242, account: "acme" };
const SHOP = { owner: "acme", name: "shop" };

/**
 * GitHub's answer for a token limited to acme/shop. The token uses GitHub's
 * newer, longer format, so nothing may assume tokens are 40 characters long.
 */
const GRANTED = {
  token: "ghs_123456_eyJ0ZXN0LW9ubHkiOiJub3QgYSByZWFsIHRva2VuIn0.test-only-signature",
  expires_at: "2026-11-14T13:00:00Z",
  permissions: { metadata: "read", issues: "write" },
  repository_selection: "selected",
  repositories: [{ name: "shop", full_name: "acme/shop" }],
};

describe("createInstallationToken", () => {
  it("asks for a token limited to one repository and the given permissions", async () => {
    const { fetchImpl, calls } = fakeFetch(201, GRANTED);

    expect(await createInstallationToken("jwt-for-tests", INSTALLATION, SHOP, { issues: "write" }, fetchImpl)).toEqual({
      ok: true,
      value: {
        token: GRANTED.token,
        expiresAtMs: Date.UTC(2026, 10, 14, 13, 0, 0),
        permissions: { metadata: "read", issues: "write" },
        repository: "shop",
      },
    });

    expect(calls[0]?.url).toBe("https://api.github.com/app/installations/4242/access_tokens");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(new Headers(calls[0]?.init?.headers).get("authorization")).toBe("Bearer jwt-for-tests");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ repositories: ["shop"], permissions: { issues: "write" } });
  });

  
  describe("refuses to ask for more than the App has, without calling GitHub", () => {
    it.each([
      ["no permissions at all (GitHub would grant everything)", {}],
      ["metadata: write (the App only has read)", { metadata: "write" }],
      ["a permission the App does not have", { workflows: "write" }],
      ["a level that does not exist", { issues: "admin" }],
    ])("%s", async (_description, permissions) => {
      const { fetchImpl, calls } = fakeFetch(201, GRANTED);
      const result = await createInstallationToken(
        "jwt-for-tests",
        INSTALLATION,
        SHOP,
        // These cases cannot be written with the right types; the cast stands in
        // for permissions that arrive from a config file at run time.
        permissions as unknown as TokenPermissions,
        fetchImpl,
      );
      expect(result).toMatchObject({ ok: false });
      expect(calls).toHaveLength(0);
    });
  });

  describe("refuses a token broader than asked for", () => {
    it.each([
      ["all repositories", { ...GRANTED, repository_selection: "all", repositories: undefined }],
      ["another repository", { ...GRANTED, repositories: [{ name: "billing" }] }],
      ["an extra repository", { ...GRANTED, repositories: [{ name: "shop" }, { name: "billing" }] }],
      ["an extra permission", { ...GRANTED, permissions: { metadata: "read", issues: "write", contents: "write" } }],
      ["a higher level", { ...GRANTED, permissions: { metadata: "read", issues: "admin" } }],
    ])("%s", async (_description, answer) => {
      const { fetchImpl, calls } = fakeFetch(201, answer);
      const result = await createInstallationToken("jwt-for-tests", INSTALLATION, SHOP, { issues: "write" }, fetchImpl);
      expect(result).toMatchObject({ ok: false });
      expect(JSON.stringify(result)).not.toContain(GRANTED.token);
      // And revoked at once, with itself, rather than left alive for its hour.
      expect(calls.slice(1).map((call) => [call.init?.method, call.url, new Headers(call.init?.headers).get("authorization")])).toEqual([
        ["DELETE", "https://api.github.com/installation/token", `Bearer ${GRANTED.token}`],
      ]);
    });
  });

  it("explains GitHub's 422 for a repository outside the installation", async () => {
    const { fetchImpl } = fakeFetch(422, { message: "There is at least one repository that does not exist or is not accessible" });
    expect(await createInstallationToken("jwt-for-tests", INSTALLATION, SHOP, { issues: "write" }, fetchImpl)).toMatchObject({
      ok: false,
      error: expect.stringContaining("acme/shop"),
    });
  });
});