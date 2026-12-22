import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_REPO_CONFIG, renderHostConfig, writeNewHostConfig, writeNewPrivateKey, readHostConfig } from "@greenwright/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CheckDeps } from "../src/check.js";
import { runRepoAdd } from "../src/repo-add.js";

/** A fresh RSA key for this test run, in memory. */
const { privateKey: PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const SHOP = { owner: "acme", name: "shop" };
const API = "https://api.github.com/repos/acme/shop";

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-repo-add-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }), { home });
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** What GitHub returns for a file. */
const fileAnswer = (text: string) => ({ type: "file", encoding: "base64", size: Buffer.byteLength(text), content: Buffer.from(text).toString("base64") });

/**
 * A fake GitHub: installed on acme/shop, default branch main. `config` is the
 * file on main (none if undefined). Tokens name their permissions, so the
 * test can see which token each request used.
 */
function fakeGitHub(config: string | undefined, { installed = true, labels = "new" as "new" | "there" | "refused" } = {}) {
  const printed: string[] = [];
  const calls: { call: string; token: string; body: unknown }[] = [];
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  const deps: CheckDeps = {
    home,
    env: {},
    print: (line) => printed.push(line),
    fetch: async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const token = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
      const body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
      calls.push({ call: `${method} ${url}`, token, body });

      if (url === `${API}/installation`) {
        return installed ? reply(200, { id: 4242, account: { login: "acme" } }) : reply(404, { message: "Not Found" });
      }
      if (url === "https://api.github.com/app/installations/4242/access_tokens") {
        const permissions = (body as { permissions: Record<string, string> }).permissions;
        return reply(201, {
          token: `test-token:${Object.entries(permissions)
            .map(([name, level]) => `${name}=${level}`)
            .sort()
            .join(",")}`,
          expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
          permissions: { metadata: "read", ...permissions },
          repository_selection: "selected",
          repositories: [{ name: "shop" }],
        });
      }
      switch (`${method} ${url}`) {
        case `GET ${API}`:
          return reply(200, { default_branch: "main" });
        case `GET ${API}/contents/.greenwright/config.yml?ref=main`:
          return config === undefined ? reply(404, { message: "Not Found" }) : reply(200, fileAnswer(config));
        case `GET ${API}/pulls?head=acme%3Agreenwright%2Fonboarding&state=open`:
          return reply(200, []);
        case `GET ${API}/git/ref/heads/main`:
          return reply(200, { object: { sha: "b".repeat(40) } });
        case `POST ${API}/git/refs`:
          return reply(201, {});
        case `PUT ${API}/contents/.greenwright/config.yml`:
          return reply(201, { content: {} });
        case `POST ${API}/pulls`:
          return reply(201, { number: 12, html_url: "https://github.com/acme/shop/pull/12" });
        case `POST ${API}/labels`:
          if (labels === "refused") return reply(403, { message: "Resource not accessible by integration" });
          return labels === "new" ? reply(201, {}) : reply(422, { message: "Validation Failed", errors: [{ code: "already_exists" }] });
        default:
          return reply(404, { message: "Not Found" });
      }
    },
  };
  return { deps, printed, calls };
}

describe("runRepoAdd", () => {
  it("proposes the default config in a pull request when the repository has none", async () => {
    const github = fakeGitHub(undefined);

    expect(await runRepoAdd(github.deps, SHOP)).toBe(0);
    expect(github.printed).toContain("✓ Proposed .greenwright/config.yml in pull request #12: https://github.com/acme/shop/pull/12");
    const put = github.calls.find((call) => call.call.startsWith("PUT "));
    expect(Buffer.from((put?.body as { content: string }).content, "base64").toString("utf8")).toBe(DEFAULT_REPO_CONFIG);
  });

  it("looks with a read-only token, and writes only with a token that may write", async () => {
    const github = fakeGitHub(undefined);
    await runRepoAdd(github.deps, SHOP);

    const reads = github.calls.filter((call) => call.call === `GET ${API}` || call.call.startsWith(`GET ${API}/contents/`));
    const writes = github.calls.filter((call) => /^(POST|PUT) https:\/\/api\.github\.com\/repos\//.test(call.call) && !call.call.endsWith("/labels"));
    expect(reads).toHaveLength(2);
    expect(new Set(reads.map((call) => call.token))).toEqual(new Set(["test-token:contents=read"]));
    expect(writes).toHaveLength(3);
    expect(new Set(writes.map((call) => call.token))).toEqual(new Set(["test-token:contents=write,pull_requests=write"]));
  });

  it("checks an existing config instead of proposing one", async () => {
    const github = fakeGitHub("version: 1\ngates:\n  spec_approval: true\n");

    expect(await runRepoAdd(github.deps, SHOP)).toBe(0);
    expect(github.printed).toContain("✓ .greenwright/config.yml on main is valid");
    expect(github.calls.some((call) => call.call.startsWith("POST ") && call.call.includes("/pulls"))).toBe(false);
  });

  it("explains what is wrong with an invalid config", async () => {
    const github = fakeGitHub("version: 1\ngates:\n  spec_aproval: true\n");

    expect(await runRepoAdd(github.deps, SHOP)).toBe(1);
    expect(github.printed[1]).toBe("✗ .greenwright/config.yml on main is not valid:");
    expect(github.printed.slice(2).join("\n")).toContain("gates");
  });

  it("says when the App is not installed on the repository", async () => {
    const github = fakeGitHub(undefined, { installed: false });

    expect(await runRepoAdd(github.deps, SHOP)).toBe(1);
    expect(github.printed[0]).toContain("not installed on acme/shop");
  });

  describe("Greenwright's labels (ADR-0023)", () => {
    it("creates them in the repository with a token that may only write issues, and says so", async () => {
      const github = fakeGitHub("version: 1\n");

      expect(await runRepoAdd(github.deps, SHOP)).toBe(0);
      const created = github.calls.filter((call) => call.call === `POST ${API}/labels`);
      expect(created.map((call) => (call.body as { name: string }).name)).toEqual([
        // The one that starts a run, so nobody has to create it by hand.
        "wright",
        "wright:intake",
        "wright:needs-info",
        "wright:baseline",
        "wright:spec",
        "wright:awaiting-spec-approval",
        "wright:build",
        "wright:review",
        "wright:awaiting-approval",
        "wright:blocked",
        "wright:failed",
        "wright:declined",
        "wright:cancelled",
        "wright:approve",
        "wright:revise",
        "wright:retry",
        "wright:cancel",
      ]);
      expect(new Set(created.map((call) => call.token))).toEqual(new Set(["test-token:issues=write"]));
      expect(github.printed).toContain("✓ Created 17 of Greenwright's labels in acme/shop");
    });

    it("says when they are there already", async () => {
      const github = fakeGitHub(undefined, { labels: "there" });

      expect(await runRepoAdd(github.deps, SHOP)).toBe(0);
      expect(github.printed).toContain("✓ Greenwright's labels are in acme/shop");
    });

    it("goes on when GitHub refuses them, saying that start and watch try again", async () => {
      const github = fakeGitHub("version: 1\n", { labels: "refused" });

      expect(await runRepoAdd(github.deps, SHOP)).toBe(0);
      expect(github.printed).toContain(
        "! Could not create Greenwright's labels in acme/shop: GitHub refused to create the label wright in acme/shop (HTTP 403); start and watch try again",
      );
      expect(github.printed.at(-1)).toBe("✓ Listed acme/shop in ~/.greenwright/config.yml (allowed providers: anthropic)");
    });
  });

  describe("the host's half of the double opt-in", () => {
    it.each([
      ["a repository that has a valid config", "version: 1\n"],
      ["a repository that gets a proposal", undefined],
    ])("lists %s in the host config", async (_description, config) => {
      const github = fakeGitHub(config);

      expect(await runRepoAdd(github.deps, SHOP)).toBe(0);
      expect(github.printed.at(-1)).toBe("✓ Listed acme/shop in ~/.greenwright/config.yml (allowed providers: anthropic)");
      const host = await readHostConfig("~/.greenwright/config.yml", { home });
      expect(host.ok && host.value.repos).toEqual({ "acme/shop": { allowed_providers: ["anthropic"] } });
    });

    it("leaves a repository that is listed already as it is", async () => {
      await runRepoAdd(fakeGitHub("version: 1\n").deps, SHOP);
      const second = fakeGitHub("version: 1\n");

      expect(await runRepoAdd(second.deps, SHOP)).toBe(0);
      expect(second.printed.at(-1)).toBe("✓ acme/shop is listed in ~/.greenwright/config.yml");
    });

    it("does not list a repository whose config is not valid", async () => {
      const github = fakeGitHub("version: 1\ngates:\n  spec_aproval: true\n");

      expect(await runRepoAdd(github.deps, SHOP)).toBe(1);
      const host = await readHostConfig("~/.greenwright/config.yml", { home });
      expect(host.ok && host.value.repos).toEqual({});
    });
  });
});
