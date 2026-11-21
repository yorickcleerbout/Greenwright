import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import { IS_WINDOWS, makeReadableByOthers } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runCheck, type CheckDeps } from "../src/check.js";

/** A fresh RSA key pair for this test run, in memory: the "App" these tests check. */
const { privateKey: PRIVATE_KEY, publicKey: PUBLIC_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** Part of what GitHub answers to GET /app. */
const APP = {
  id: 123456,
  slug: "greenwright-yorick",
  name: "Greenwright (yorick)",
  html_url: "https://github.com/apps/greenwright-yorick",
  owner: { login: "yorick" },
  installations_count: 0,
};

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-check-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig(
    "~/.greenwright/config.yml",
    renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }),
    { home },
  );
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** A test-only installation token, in GitHub's newer, longer format. */
const TOKEN = "ghs_123456_eyJ0ZXN0LW9ubHkiOiJub3QgYSByZWFsIHRva2VuIn0.test-only-signature";

/** What the fake GitHub should do. */
interface FakeOptions {
  /** The status for GET /app; anything but 200 refuses. */
  appStatus?: number;
  /** Whether the App is installed on acme/shop. */
  installed?: boolean;
}

/**
 * A fake GitHub that does what the real one does with an App JWT (check its
 * signature against the App's public key, and that it names App 123456), and
 * answers the four requests Greenwright makes: the App, the installation, the
 * token, and the repository (which needs that token).
 */
function fakeGitHub({ appStatus = 200, installed = true }: FakeOptions = {}) {
  const printed: string[] = [];
  const requests: string[] = [];
  const tokenBodies: unknown[] = [];

  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  const deps: CheckDeps = {
    home,
    env: {},
    print: (line) => printed.push(line),
    fetch: async (input, init) => {
      const url = String(input);
      requests.push(url);
      const bearer = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");

      // The repository itself is read with the installation token, not the JWT.
      if (url === "https://api.github.com/repos/acme/shop") {
        return bearer === TOKEN ? reply(200, { full_name: "acme/shop" }) : reply(401, { message: "Bad credentials" });
      }

      const [header = "", payload = "", signature = ""] = bearer.split(".");
      const signed = verify("sha256", Buffer.from(`${header}.${payload}`), PUBLIC_KEY, Buffer.from(signature, "base64url"));
      const claims = signed ? (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iss?: unknown }) : {};
      if (claims.iss !== "123456") {
        return reply(401, { message: "A JSON web token could not be decoded" });
      }

      switch (url) {
        case "https://api.github.com/app":
          return reply(appStatus, APP);
        case "https://api.github.com/repos/acme/shop/installation":
          return installed ? reply(200, { id: 4242, account: { login: "acme" } }) : reply(404, { message: "Not Found" });
        case "https://api.github.com/app/installations/4242/access_tokens":
          tokenBodies.push(JSON.parse(String(init?.body)));
          return reply(201, {
            token: TOKEN,
            expires_at: "2026-11-14T13:00:00Z",
            permissions: { metadata: "read" },
            repository_selection: "selected",
            repositories: [{ name: "shop" }],
          });
        default:
          return reply(404, { message: "Not Found" });
      }
    },
  };
  return { deps, printed, requests, tokenBodies };
}

describe("runCheck", () => {
  it("confirms the config, the key and the App with GitHub", async () => {
    const github = fakeGitHub();
    expect(await runCheck(github.deps)).toBe(0);

    expect(github.requests).toEqual(["https://api.github.com/app"]);
    expect(github.printed).toEqual([
      "✓ Host config is valid",
      "✓ Private key ~/.greenwright/app.pem is readable by its owner only",
      "✓ GitHub recognises Greenwright (yorick) (App ID 123456)",
      "  Installed on 0 account(s); install it from https://github.com/apps/greenwright-yorick/installations/new",
    ]);
  });

  it("says to run init when there is no host config, without calling GitHub", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    const github = fakeGitHub();

    expect(await runCheck(github.deps)).toBe(1);
    expect(github.printed.join("\n")).toContain("run greenwright init first");
    expect(github.requests).toEqual([]);
  });

  it("refuses a key other users can read, without calling GitHub", async () => {
    await makeReadableByOthers(join(home, ".greenwright", "app.pem"), "file");
    const github = fakeGitHub();

    expect(await runCheck(github.deps)).toBe(1);
    expect(github.printed.join("\n")).toContain(IS_WINDOWS ? "icacls" : "chmod 600");
    expect(github.requests).toEqual([]);
  });

  it("explains a refusal by GitHub", async () => {
    const github = fakeGitHub({ appStatus: 401 });

    expect(await runCheck(github.deps)).toBe(1);
    expect(github.printed.join("\n")).toContain("clock");
  });

  describe("with --repo", () => {
    const SHOP = { owner: "acme", name: "shop" };

    it("gets a token limited to that repository and metadata: read, and uses it", async () => {
      const github = fakeGitHub();
      expect(await runCheck(github.deps, { repo: SHOP })).toBe(0);

      expect(github.tokenBodies).toEqual([{ repositories: ["shop"], permissions: { metadata: "read" } }]);
      expect(github.requests.at(-1)).toBe("https://api.github.com/repos/acme/shop");
      expect(github.printed.slice(-2)).toEqual([
        "✓ The App is installed on acme/shop (installation 4242)",
        "✓ A token limited to acme/shop with metadata: read works (valid until 2026-11-14T13:00:00.000Z; kept in memory only)",
      ]);
    });

    it("never prints the token", async () => {
      const github = fakeGitHub();
      await runCheck(github.deps, { repo: SHOP });
      expect(github.printed.join("\n")).not.toContain(TOKEN);
    });

    it("says how to install the App when it is not installed there", async () => {
      const github = fakeGitHub({ installed: false });
      expect(await runCheck(github.deps, { repo: SHOP })).toBe(1);
      expect(github.printed.at(-1)).toContain("not installed on acme/shop");
      expect(github.printed.at(-1)).toContain("/installations/new");
    });
  });
});