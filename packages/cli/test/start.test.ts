import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_REPO_CONFIG, addRepoToHostConfig, renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import { openStore } from "@greenwright/core";
import type { AdminClient } from "@greenwright/proxy";
import { describeRuntime } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ProxiesRequest, RunningProxies } from "../src/proxies.js";
import { runStart } from "../src/start.js";
import type { WatchDeps } from "../src/watch.js";

/** A fresh RSA key for this test run, in memory. */
const { privateKey: PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

/** Test-only tokens: the fake GitHub hands out one that can read and one that can write issues. */
const READ_TOKEN = "ghs_123456_test-only-issues-read";
const WRITE_TOKEN = "ghs_123456_test-only-issues-write";
const OPTIONS = { label: "wright", intervalMs: 60_000 };
const APP = {
  id: 123456,
  slug: "greenwright-test",
  name: "Greenwright (test)",
  html_url: "https://github.com/apps/greenwright-test",
  owner: { login: "acme" },
};
const CONFIG = "~/.greenwright/config.yml";

const issue = (repo: string, number: number) => ({
  number,
  title: `Issue ${number}`,
  html_url: `https://github.com/${repo}/issues/${number}`,
  user: { login: "dana" },
});

/** A temporary home with the files `greenwright init` would have written, listing acme/shop and acme/web. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-start-"));
  await writeNewPrivateKey("~/.greenwright/app.pem", PRIVATE_KEY, { home });
  await writeHostConfig();
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Writes the host config with `extra` sections added, listing `repos`. */
async function writeHostConfig({ repos = ["acme/shop", "acme/web"], extra = "" } = {}): Promise<void> {
  await rm(join(home, ".greenwright", "config.yml"), { force: true });
  await writeNewHostConfig(CONFIG, renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }) + extra, { home });
  for (const repo of repos) {
    await addRepoToHostConfig(CONFIG, repo, ["anthropic"], { home });
  }
}

/** What the fake GitHub's repositories hold, and what it does along the way. */
interface Repos {
  /** Each repository's answers to the issue list, one per poll; when a script runs out, the list stays as it was (304). */
  readonly scripts: Record<string, { status: number; body: unknown; etag?: string }[]>;
  /** Each repository's .greenwright/config.yml; the proposed default unless set, none if null. */
  readonly configs?: Record<string, string | null>;
  /** Called before each answer to a repository's issue list, with how many it answered before: to change the host config, say. */
  readonly onPoll?: (repo: string, polls: number) => Promise<void>;
  /** When start is stopped, as Ctrl+C would: once this holds; once every script has run out, unless given. */
  readonly until?: (printed: readonly string[]) => boolean;
}

/** A fake GitHub serving several repositories, and the deps start runs with. */
function fakeGitHub(repos: Repos) {
  const printed: string[] = [];
  const configs: Record<string, string | null> = { ...repos.configs };
  const polls: Record<string, number> = {};
  const controller = new AbortController();
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(body === null ? null : JSON.stringify(body), { status, headers });
  const done = () => (repos.until === undefined ? Object.values(repos.scripts).every((script) => script.length === 0) : repos.until(printed));
  let nextCommentId = 1000;

  const deps: WatchDeps = {
    home,
    env: {},
    signal: controller.signal,
    leaseHolder: "test-host:1:abcd",
    print: (line) => printed.push(line),
    // Lets the other repositories' loops run, as time passing would.
    sleep: () => new Promise((resolve) => setImmediate(resolve)),
    fetch: async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const bearer = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer /, "");
      if (url === "https://api.github.com/app") return reply(200, APP);
      const match = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+?)(\/.*|\?.*)?$/.exec(url);
      if (match === null) {
        if (/\/app\/installations\/\d+\/access_tokens$/.test(url)) {
          const asked = JSON.parse(String(init?.body)) as { permissions: { issues?: string }; repositories?: string[] };
          return reply(201, {
            token: asked.permissions.issues === "write" ? WRITE_TOKEN : READ_TOKEN,
            expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
            permissions: { metadata: "read", ...asked.permissions },
            repository_selection: "selected",
            repositories: (asked.repositories ?? []).map((name) => ({ name })),
          });
        }
        return reply(404, { message: "Not Found" });
      }
      const repo = match[1] ?? "";
      const rest = match[2] ?? "";
      if (rest === "") return reply(200, { default_branch: "main" });
      if (rest === "/installation") return reply(200, { id: 4242, account: { login: "acme" } });
      if (rest === "/contents/.greenwright/config.yml?ref=main") {
        const text = configs[repo] === undefined ? DEFAULT_REPO_CONFIG : configs[repo];
        return text === null
          ? reply(404, { message: "Not Found" })
          : reply(200, { type: "file", encoding: "base64", size: Buffer.byteLength(text), content: Buffer.from(text).toString("base64") });
      }
      if (rest.startsWith("/issues?")) {
        if (bearer !== READ_TOKEN) return reply(401, { message: "Bad credentials" });
        await repos.onPoll?.(repo, polls[repo] ?? 0);
        polls[repo] = (polls[repo] ?? 0) + 1;
        const answer = repos.scripts[repo]?.shift();
        if (done()) controller.abort();
        return answer === undefined ? reply(304, null) : reply(answer.status, answer.body, answer.etag === undefined ? {} : { etag: answer.etag });
      }
      if (/^\/issues\/\d+\/events\?per_page=100$/.test(rest)) return reply(200, [{ event: "labeled", actor: { login: "tara" }, label: { name: "wright" } }]);
      if (/^\/collaborators\/tara\/permission$/.test(rest))
        return reply(200, { permission: "read", role_name: "triage", user: { permissions: { pull: true, triage: true } } });
      if (/^\/issues\/\d+\/comments/.test(rest)) {
        if (method === "GET") return reply(200, []);
        if (bearer !== WRITE_TOKEN) return reply(403, { message: "Resource not accessible by integration" });
        const body = (JSON.parse(String(init?.body)) as { body: string }).body;
        return reply(201, { id: (nextCommentId += 1), body, user: { login: `${APP.slug}[bot]` }, created_at: new Date().toISOString() });
      }
      if (/^\/issues\/comments\/\d+$/.test(rest) && method === "PATCH") return reply(200, { id: 1, body: "" });
      return reply(404, { message: "Not Found" });
    },
  };
  return { deps, printed, configs };
}

describe("runStart", () => {
  it("watches every repository the host config lists, in one process, and each line names its repository", async () => {
    const github = fakeGitHub({
      scripts: {
        "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }],
        "acme/web": [{ status: 200, body: [issue("acme/web", 3)], etag: '"w1"' }],
      },
    });

    expect(await runStart(github.deps, OPTIONS)).toBe(0);
    expect(github.printed[0]).toBe('Watching the repositories in ~/.greenwright/config.yml for issues labelled "wright" (Ctrl+C to stop)');
    expect(github.printed).toContain("[acme/shop] Watching");
    expect(github.printed).toContain("[acme/web] Watching");
    expect(github.printed).toContain(
      "[acme/shop] + picked up: #7 Issue 7 (by dana) https://github.com/acme/shop/issues/7 [intake]; label added by tara (triage)",
    );
    expect(github.printed).toContain(
      "[acme/web] + picked up: #3 Issue 3 (by dana) https://github.com/acme/web/issues/3 [intake]; label added by tara (triage)",
    );
    expect(github.printed.at(-1)).toBe("Stopped watching.");
    // Every line after the first names its repository, but the last.
    expect(github.printed.slice(1, -1).every((line) => line.startsWith("[acme/shop] ") || line.startsWith("[acme/web] "))).toBe(true);

    const opened = await openStore(join(home, ".greenwright", "state.db"));
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.value.get({ repo: "acme/shop", number: 7 })).toMatchObject({ ok: true, value: { state: { kind: "awaiting-spec-approval" } } });
    expect(opened.value.get({ repo: "acme/web", number: 3 })).toMatchObject({ ok: true, value: { state: { kind: "awaiting-spec-approval" } } });
    opened.value.close();
  });

  it("runs one pair of proxies for every repository, named for start, and stops them once", async () => {
    const MODELS = `
models:
  claude-haiku-5-5:
    provider: anthropic
    prices: { input: 0.10, output: 0.50, cache_write: 0.20, cache_read: 0.01 }
agents:
  intake: { model: claude-haiku-5-5 }
  spec_writer: { model: claude-haiku-5-5 }
  planner: { model: claude-haiku-5-5 }
  builder: { model: claude-haiku-5-5 }
  reviewer: { model: claude-haiku-5-5 }
proxies:
  image: docker.io/library/node@sha256:${"e".repeat(64)}
`;
    await writeHostConfig({ extra: MODELS });
    const requests: ProxiesRequest[] = [];
    let stopped = 0;
    const admin: AdminClient = {
      issue: async () => ({ ok: true, value: "gwr_test-only-token" }),
      usage: async () => ({ ok: true, value: { tokens: 0, costUsd: 0 } }),
      revoke: async () => ({ ok: true, value: undefined }),
    };
    const running: RunningProxies = {
      runtime: { command: "podman", platform: process.platform },
      admin,
      modelUrl: "http://10.89.0.7:8080",
      egressEnv: { HTTPS_PROXY: "http://10.89.1.2:3128" },
      stop: async () => {
        stopped += 1;
      },
    };
    const github = fakeGitHub({ scripts: { "acme/shop": [{ status: 200, body: [], etag: '"s1"' }], "acme/web": [{ status: 200, body: [], etag: '"w1"' }] } });

    const env = { ANTHROPIC_API_KEY: "sk-ant-test-only-not-a-real-key-0123456789" };
    const startProxies = async (request: ProxiesRequest) => (requests.push(request), { ok: true as const, value: running });
    expect(await runStart({ ...github.deps, env, startProxies }, OPTIONS)).toBe(0);
    expect(requests.map((request) => request.instance)).toEqual(["all"]);
    expect(stopped).toBe(1);
    expect(github.printed.filter((line) => line.includes("Model proxy and egress proxy running"))).toEqual([
      `✓ Model proxy and egress proxy running (${describeRuntime(running.runtime)})`,
    ]);
  });
});
