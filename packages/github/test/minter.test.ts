import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createAppMinter } from "../src/index.js";

/** A fresh RSA key pair for this test run, in memory: the App these tests mint tokens for. */
const { privateKey: PRIVATE_KEY, publicKey: PUBLIC_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const NOW_MS = Date.UTC(2026, 10, 14, 12, 0, 0);
const SHOP = { owner: "acme", name: "shop" };
const TOKEN = "ghs_123456_eyJ0ZXN0LW9ubHkiOiJub3QgYSByZWFsIHRva2VuIn0.test-only-signature";

/**
 * A fake GitHub that only answers JWTs signed with the App's key for App
 * 123456, and records the time claims of every JWT it sees.
 */
function fakeGitHub({ installed = true } = {}) {
  const requests: string[] = [];
  const issuedAt: unknown[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push(url);
    const jwt = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
    const [header = "", payload = "", signature = ""] = jwt.split(".");
    if (!verify("sha256", Buffer.from(`${header}.${payload}`), PUBLIC_KEY, Buffer.from(signature, "base64url"))) {
      return reply(401, { message: "A JSON web token could not be decoded" });
    }
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iss?: unknown; iat?: unknown };
    issuedAt.push(claims.iat);
    if (claims.iss !== "123456") {
      return reply(401, { message: "A JSON web token could not be decoded" });
    }

    if (url === "https://api.github.com/repos/acme/shop/installation") {
      return installed ? reply(200, { id: 4242, account: { login: "acme" } }) : reply(404, { message: "Not Found" });
    }
    if (url === "https://api.github.com/app/installations/4242/access_tokens") {
      return reply(201, {
        token: TOKEN,
        expires_at: "2026-11-14T13:00:00Z",
        permissions: { metadata: "read", issues: "read" },
        repository_selection: "selected",
        repositories: [{ name: "shop" }],
      });
    }
    return reply(404, { message: "Not Found" });
  };
  return { fetchImpl, requests, issuedAt };
}

describe("createAppMinter", () => {
  it("signs a JWT, finds the installation, and gets a narrow token", async () => {
    const github = fakeGitHub();
    const mint = createAppMinter({ appId: 123456, privateKey: PRIVATE_KEY }, github.fetchImpl, () => NOW_MS);

    expect(await mint(SHOP, { issues: "read" })).toMatchObject({ ok: true, value: { token: TOKEN, repository: "shop" } });
    expect(github.requests).toEqual([
      "https://api.github.com/repos/acme/shop/installation",
      "https://api.github.com/app/installations/4242/access_tokens",
    ]);
    // Both requests used a JWT dated by the injected clock (a minute early, as always).
    expect(github.issuedAt).toEqual([NOW_MS / 1000 - 60, NOW_MS / 1000 - 60]);
  });

  it("passes on the reason when the App is not installed on the repository", async () => {
    const github = fakeGitHub({ installed: false });
    const mint = createAppMinter({ appId: 123456, privateKey: PRIVATE_KEY }, github.fetchImpl, () => NOW_MS);

    expect(await mint(SHOP, { issues: "read" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("not installed on acme/shop"),
    });
  });

  it("passes on the reason when the key is unusable, without calling GitHub", async () => {
    const github = fakeGitHub();
    const mint = createAppMinter({ appId: 123456, privateKey: "not a key" }, github.fetchImpl, () => NOW_MS);

    expect(await mint(SHOP, { issues: "read" })).toMatchObject({ ok: false });
    expect(github.requests).toEqual([]);
  });
});