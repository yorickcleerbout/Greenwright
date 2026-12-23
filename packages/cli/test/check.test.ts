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

/** The App's client ID, as GitHub gives it in the manifest exchange. */
const CLIENT_ID = "Iv23liTestOnly0123";

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-check-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }), { home });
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
  /** The rules GitHub lists for acme/shop's default branch, main. */
  rules?: unknown[] | { readonly message: string };
}

/**
 * A fake GitHub that does what the real one does with an App JWT (check its
 * signature against the App's public key, and that it names App 123456), and
 * answers the four requests Greenwright makes: the App, the installation, the
 * token, and the repository (which needs that token).
 */
function fakeGitHub({ appStatus = 200, installed = true, rules = [] }: FakeOptions = {}) {
  const printed: string[] = [];
  const requests: string[] = [];
  const tokenBodies: unknown[] = [];
  /** Who each JWT said it was: GitHub accepts the App ID or its client ID. */
  const issuers: unknown[] = [];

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
        return bearer === TOKEN ? reply(200, { full_name: "acme/shop", default_branch: "main" }) : reply(401, { message: "Bad credentials" });
      }
      // Its default branch's rules, with the same token: metadata: read is enough.
      if (url === "https://api.github.com/repos/acme/shop/rules/branches/main?per_page=100") {
        return bearer === TOKEN ? (Array.isArray(rules) ? reply(200, rules) : reply(403, rules)) : reply(401, { message: "Bad credentials" });
      }

      const [header = "", payload = "", signature = ""] = bearer.split(".");
      const signed = verify("sha256", Buffer.from(`${header}.${payload}`), PUBLIC_KEY, Buffer.from(signature, "base64url"));
      const claims = signed ? (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iss?: unknown }) : {};
      issuers.push(claims.iss);
      if (claims.iss !== "123456" && claims.iss !== CLIENT_ID) {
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
  return { deps, printed, requests, tokenBodies, issuers };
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

  it("names the App by its client ID when the host config has it, and by its App ID when not", async () => {
    const older = fakeGitHub();
    expect(await runCheck(older.deps)).toBe(0);
    expect(older.issuers).toEqual(["123456"]);

    await rm(join(home, ".greenwright", "config.yml"));
    await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, clientId: CLIENT_ID, privateKeyPath: "~/.greenwright/app.pem" }), {
      home,
    });
    const github = fakeGitHub();
    expect(await runCheck(github.deps)).toBe(0);
    expect(github.issuers).toEqual([CLIENT_ID]);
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
      expect(github.requests).toContain("https://api.github.com/repos/acme/shop");
      expect(github.printed).toContain("✓ The App is installed on acme/shop (installation 4242)");
      expect(github.printed).toContain("✓ A token limited to acme/shop with metadata: read works (valid until 2026-11-14T13:00:00.000Z; kept in memory only)");
    });

    it("says that main requires Greenwright's checks from this App and an approval, so nothing merges past them", async () => {
      const github = fakeGitHub({
        rules: [
          {
            type: "required_status_checks",
            parameters: {
              required_status_checks: [
                { context: "greenwright / tdd", integration_id: 123456 },
                { context: "greenwright / review: correctness", integration_id: 123456 },
                { context: "greenwright / review: tests", integration_id: 123456 },
              ],
            },
          },
          { type: "pull_request", parameters: { required_approving_review_count: 1 } },
        ],
      });
      expect(await runCheck(github.deps, { repo: SHOP })).toBe(0);
      expect(github.printed.slice(-3)).toEqual([
        "✓ main requires greenwright / tdd from this App",
        "✓ main requires the reviewers' checks from this App: correctness, tests",
        "✓ main requires 1 approving review before a merge",
      ]);
    });

    it("says that no rule can stop a merge in a private repository on a free plan, instead of what to add", async () => {
      const github = fakeGitHub({ rules: { message: "Upgrade to GitHub Pro or make this repository public to enable this feature." } });
      expect(await runCheck(github.deps, { repo: SHOP })).toBe(0);
      expect(github.printed.at(-1)).toBe(
        "! main has no rules: GitHub has none for a private repository on a free plan, so anyone with write access can merge without Greenwright's checks or a review",
      );
      expect(github.printed.join("\n")).not.toContain("Add a ruleset");
    });

    it("warns, without failing, when main does not stop a merge past Greenwright's checks", async () => {
      const github = fakeGitHub({ rules: [] });
      expect(await runCheck(github.deps, { repo: SHOP })).toBe(0);
      expect(github.printed.slice(-3)).toEqual([
        "! main does not require greenwright / tdd from this App: a pull request whose tests were not built first could be merged. Add a ruleset (docs/setup.md, step 7)",
        "! main requires none of Greenwright's review checks (greenwright / review: <name>)",
        "! main requires no approving review: a pull request could be merged without a person reading it",
      ]);
    });

    it("warns when main takes greenwright / tdd from any source, which anyone who can write a status could fake", async () => {
      const github = fakeGitHub({
        rules: [
          { type: "required_status_checks", parameters: { required_status_checks: [{ context: "greenwright / tdd" }] } },
          { type: "pull_request", parameters: { required_approving_review_count: 1 } },
        ],
      });
      expect(await runCheck(github.deps, { repo: SHOP })).toBe(0);
      expect(github.printed).toContain(
        "! main requires greenwright / tdd from any source: choose this App as its source in the ruleset, or anyone who can write a status can pass it",
      );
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
