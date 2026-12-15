import { describe, expect, it } from "vitest";
import { exchangeCode } from "../src/index.js";

/** A test-only key that only looks like one; no test ever calls the real GitHub. */
const PEM = "-----BEGIN RSA PRIVATE KEY-----\nTEST-ONLY-NOT-A-REAL-KEY\n-----END RSA PRIVATE KEY-----\n";

/** The fields GitHub returns that Greenwright keeps, plus some it ignores. */
const CREATED = {
  id: 123456,
  slug: "greenwright-acme",
  name: "Greenwright (acme)",
  html_url: "https://github.com/apps/greenwright-acme",
  owner: { login: "acme" },
  pem: PEM,
  webhook_secret: "whsec-test-only",
  client_id: "Iv1.test-only",
  client_secret: "test-only-client-secret",
};

/** A stand-in for fetch that records every request and answers with `status` and `body`. */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

describe("exchangeCode", () => {
  it("posts the code to GitHub's conversion endpoint", async () => {
    const { fetchImpl, calls } = fakeFetch(201, CREATED);
    await exchangeCode("a180b1a3d263c81bc6441d7b990bae27d4c10679", fetchImpl);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.github.com/app-manifests/a180b1a3d263c81bc6441d7b990bae27d4c10679/conversions");
    expect(calls[0]?.init?.method).toBe("POST");
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("accept")).toBe("application/vnd.github+json");
    expect(headers.get("x-github-api-version")).toBe("2022-11-28");
  });

  it("returns the App, keeping only the fields Greenwright needs", async () => {
    const { fetchImpl } = fakeFetch(201, CREATED);
    expect(await exchangeCode("abc123", fetchImpl)).toEqual({
      ok: true,
      value: {
        id: 123456,
        slug: "greenwright-acme",
        name: "Greenwright (acme)",
        html_url: "https://github.com/apps/greenwright-acme",
        owner: { login: "acme" },
        pem: PEM,
        webhook_secret: "whsec-test-only",
        // The client ID names the App in its JWTs; the client secret is never kept.
        client_id: "Iv1.test-only",
      },
    });
  });

  
  it.each(["..", "../user", "abc/def", ""])("refuses the code %j without calling GitHub", async (code) => {
    const { fetchImpl, calls } = fakeFetch(201, CREATED);
    expect(await exchangeCode(code, fetchImpl)).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  it("reports a refused code without repeating GitHub's answer", async () => {
    const { fetchImpl } = fakeFetch(404, { message: "Not Found", pem: PEM });
    const result = await exchangeCode("abc123", fetchImpl);

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("HTTP 404") });
    expect(JSON.stringify(result)).not.toContain("PRIVATE KEY");
  });

  it.each([
    ["is not JSON", "<html>oops</html>"],
    ["has no private key", { ...CREATED, pem: undefined }],
    ["has a public key instead", { ...CREATED, pem: "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n" }],
  ])("refuses an answer that %s", async (_description, body) => {
    const { fetchImpl } = fakeFetch(201, body);
    // .resolves: if exchangeCode threw instead of returning, this is an
    // assertion failure ("promise rejected instead of resolving").
    await expect(exchangeCode("abc123", fetchImpl)).resolves.toMatchObject({ ok: false });
  });

  it("reports a network failure instead of throwing", async () => {
    const failing: typeof fetch = async () => {
      throw new TypeError("fetch failed");
    };
    await expect(exchangeCode("abc123", failing)).resolves.toEqual({
      ok: false,
      error: "could not reach GitHub: fetch failed",
    });
  });
});