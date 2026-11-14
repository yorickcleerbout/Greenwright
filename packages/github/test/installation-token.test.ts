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
});