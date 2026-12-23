import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_REPO_CONFIG,
  addRepoToHostConfig,
  readDashboardToken,
  removeRepoFromHostConfig,
  renderHostConfig,
  writeNewHostConfig,
  writeNewPrivateKey,
} from "@greenwright/config";
import { createStubAgents, openStore } from "@greenwright/core";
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
/** How long a test of start may run before the fake GitHub stops it: less than Vitest's time for a test. */
const GIVE_UP_MS = process.platform === "win32" ? 25_000 : 4_000;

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

/** Writes the host config with `extra` sections added, listing `repos`, with `runs` as limits.max_concurrent_runs when given. No dashboard, unless it is given a port. */
async function writeHostConfig({
  repos = ["acme/shop", "acme/web"],
  extra = "",
  runs = undefined as number | undefined,
  port = undefined as number | undefined,
} = {}): Promise<void> {
  await rm(join(home, ".greenwright", "config.yml"), { force: true });
  const text = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });
  const limited = runs === undefined ? text : text.replace("  max_runtime_minutes: 90", `  max_runtime_minutes: 90\n  max_concurrent_runs: ${runs}`);
  // Tests run side by side, and perhaps next to a real start: none takes the default port.
  const dashboard = port === undefined ? "dashboard:\n  enabled: false\n" : `dashboard:\n  port: ${port}\n`;
  await writeNewHostConfig(CONFIG, `${limited}${extra}\n${dashboard}`, { home });
  for (const repo of repos) {
    await addRepoToHostConfig(CONFIG, repo, ["anthropic"], { home });
  }
}

/**
 * Time passing, for start's loops: a poll's wait lets the other loops run,
 * and a wait for the next check of the host config is a real pause of 20 ms.
 * Without it, start would read the host config without a break, and on
 * Windows each read opens it in PowerShell, which keeps a test's own edit
 * of the file from going through; in real use the checks are minutes apart.
 */
const pause = (ms: number) => new Promise<void>((resolve) => (ms >= OPTIONS.intervalMs * 5 ? setTimeout(resolve, 20) : setImmediate(resolve)));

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
  /** The comments Greenwright posted: its status comments. */
  const comments: { repo: string; issue: number; body: string }[] = [];
  const configs: Record<string, string | null> = { ...repos.configs };
  const polls: Record<string, number> = {};
  const last: Record<string, { status: number; body: unknown; etag?: string }> = {};
  const controller = new AbortController();
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(body === null ? null : JSON.stringify(body), { status, headers });
  const done = () => (repos.until === undefined ? Object.values(repos.scripts).every((script) => script.length === 0) : repos.until(printed));
  let nextCommentId = 1000;
  const started = Date.now();

  const deps: WatchDeps = {
    home,
    env: {},
    signal: controller.signal,
    leaseHolder: "test-host:1:abcd",
    print: (line) => printed.push(line),
    // Lets the other repositories' loops run, as time passing would.
    sleep: (ms) => pause(ms),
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
        // A script that ran out answers as GitHub would: the list unchanged, so
        // 304 to a poll that sends its ETag, and the last list again to one
        // that does not (as after an issue that waits for its turn).
        const answer = repos.scripts[repo]?.shift() ?? (new Headers(init?.headers).has("if-none-match") ? undefined : last[repo]);
        if (answer !== undefined) last[repo] = answer;
        // Stopped once the test's condition holds, or, so that a test whose
        // condition never comes fails instead of hanging, after a while. A
        // while, not a number of polls: on Windows, reading the host config
        // checks its access control list through PowerShell, which takes up
        // to a second (ADR-0015), and the other repositories poll hundreds
        // of times meanwhile. Within Vitest's time for a test (vitest.config.ts).
        if (done() || Date.now() - started >= GIVE_UP_MS) controller.abort();
        return answer === undefined ? reply(304, null) : reply(answer.status, answer.body, answer.etag === undefined ? {} : { etag: answer.etag });
      }
      // Labels: created, and set on issues, as GitHub would.
      if (rest === "/labels" && method === "POST") return reply(201, {});
      if (/^\/issues\/\d+\/labels/.test(rest)) return reply(200, []);
      if (/^\/issues\/\d+\/events\?per_page=100$/.test(rest))
        return reply(200, [{ id: 1, event: "labeled", actor: { login: "tara" }, label: { name: "wright" }, created_at: "2020-01-01T00:00:00Z" }]);
      if (/^\/collaborators\/tara\/permission$/.test(rest))
        return reply(200, { permission: "read", role_name: "triage", user: { permissions: { pull: true, triage: true } } });
      if (/^\/issues\/\d+\/comments/.test(rest)) {
        if (method === "GET") return reply(200, []);
        if (bearer !== WRITE_TOKEN) return reply(403, { message: "Resource not accessible by integration" });
        const body = (JSON.parse(String(init?.body)) as { body: string }).body;
        comments.push({ repo, issue: Number(/^\/issues\/(\d+)/.exec(rest)?.[1]), body });
        return reply(201, { id: (nextCommentId += 1), body, user: { login: `${APP.slug}[bot]` }, created_at: new Date().toISOString() });
      }
      if (/^\/issues\/comments\/\d+$/.test(rest) && method === "PATCH") return reply(200, { id: 1, body: "" });
      return reply(404, { message: "Not Found" });
    },
  };
  return { deps, printed, configs, comments, stop: () => controller.abort() };
}

/** Listens on a free port of this machine: the port, and how to give it back. */
async function takePort(): Promise<{ readonly port: number; readonly release: () => Promise<void> }> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as { port: number }).port, release: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** A model for every agent, so start uses the real ones. */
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
const env = { ANTHROPIC_API_KEY: "sk-ant-test-only-not-a-real-key-0123456789" };

/** Proxies that run nowhere; `onStop` hears when they are stopped. */
function fakeProxies(onStop: () => void = () => {}): RunningProxies {
  const admin: AdminClient = {
    issue: async () => ({ ok: true, value: "gwr_test-only-token" }),
    usage: async () => ({ ok: true, value: { tokens: 0, costUsd: 0 } }),
    revoke: async () => ({ ok: true, value: undefined }),
  };
  return {
    runtime: { command: "podman", platform: process.platform },
    admin,
    modelUrl: "http://10.89.0.7:8080",
    egressEnv: { HTTPS_PROXY: "http://10.89.1.2:3128" },
    stop: async () => onStop(),
  };
}

describe("runStart", () => {
  describe("the dashboard (ADR-0024)", () => {
    it("is served while start runs, to whoever has the token, which is never printed, and ends with start", async () => {
      const { port, release } = await takePort();
      await release();
      await writeHostConfig({ repos: ["acme/shop", "acme/web"], port });
      const url = `http://127.0.0.1:${port}/api/overview`;
      let seen: { readonly status: number; readonly body: unknown } | undefined;
      const github = fakeGitHub({
        scripts: { "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }] },
        // acme/web has no config of its own: not watched yet, which the dashboard says too.
        configs: { "acme/web": null },
        onPoll: async (_repo, polls) => {
          // Once #7 was handled and acme/web was tried: the two loops run side by side.
          if (polls === 0 || seen !== undefined || !github.printed.some((line) => line.startsWith("[acme/web] ! Not watched yet"))) return;
          const token = await readDashboardToken({ home });
          const answer = await fetch(url, { headers: { authorization: `Bearer ${token.ok ? token.value : ""}` } }).catch(() => undefined);
          seen = answer === undefined ? { status: 0, body: undefined } : { status: answer.status, body: await answer.json() };
        },
        until: () => seen !== undefined,
      });

      expect(await runStart(github.deps, OPTIONS)).toBe(0);
      expect(github.printed).toContain(`✓ The dashboard is on http://127.0.0.1:${port}; greenwright dashboard prints the address to open`);
      expect(seen).toMatchObject({
        status: 200,
        body: {
          // Nothing is at work once #7 waits at its gate; two may be, by default.
          agents: { working: 0, max: 2 },
          repos: [
            { name: "acme/shop", watching: true },
            { name: "acme/web", watching: false, problem: expect.stringContaining(".greenwright/config.yml") },
          ],
          waiting: [{ repo: "acme/shop", number: 7, title: "Issue 7", state: { kind: "awaiting-spec-approval" } }],
        },
      });
      const token = await readDashboardToken({ home });
      expect(token).toMatchObject({ ok: true, value: expect.any(String) });
      expect(github.printed.join("\n")).not.toContain(token.ok ? token.value : "");
      await expect(fetch(url)).rejects.toThrow();
    });

    it("gives the labelled issues that wait while another is worked on, and what the agents say while they work, which is kept for after a restart", async () => {
      const { port, release } = await takePort();
      await release();
      await writeHostConfig({ repos: ["acme/shop"], port, extra: MODELS });
      const ask = async (path: string): Promise<unknown> => {
        const token = await readDashboardToken({ home });
        const headers = { authorization: `Bearer ${token.ok ? token.value : ""}` };
        const answer = await fetch(`http://127.0.0.1:${port}/api/${path}`, { headers }).catch(() => undefined);
        return (await answer?.json()) ?? "no answer";
      };
      let seen: unknown;
      let ready: unknown;
      let agents: unknown;
      const github = fakeGitHub({
        scripts: { "acme/shop": [{ status: 200, body: [issue("acme/shop", 7), issue("acme/shop", 8)], etag: '"s1"' }] },
        onPoll: async (_repo, polls) => {
          if (polls === 0 || seen !== undefined) return;
          agents = await ask("agents");
          seen = await ask("issues/acme/shop/7/output");
        },
        until: () => seen !== undefined,
      });
      const run = async () => ({ ok: false as const, error: "no container runtime in this test" });
      const fetchImpl: typeof fetch = async (input, init) => {
        // The first agent at work reads #7.
        if (String(input).endsWith("/issues/7")) ready ??= ((await ask("overview")) as { ready?: unknown }).ready;
        return github.deps.fetch(input, init);
      };
      expect(await runStart({ ...github.deps, fetch: fetchImpl, env, run, startProxies: async () => ({ ok: true, value: fakeProxies() }) }, OPTIONS)).toBe(0);
      expect(agents).toHaveLength(5);
      expect(agents).toContainEqual(expect.objectContaining({ name: "spec-writer", model: { name: expect.any(String), provider: "anthropic" } }));
      expect(ready).toEqual([{ repo: "acme/shop", number: 8, title: "Issue 8" }]);
      expect(seen).toMatchObject({ last: 1, lines: [{ seq: 1, stage: "intake", kind: "note", text: "reading the issue" }] });
      expect(await readFile(join(home, ".greenwright", "output", "acme_shop_7.jsonl"), "utf8")).toContain("reading the issue");
    });

    it("carries out an action asked on it, in the repository it is about, without waiting for the next poll", async () => {
      const { port, release } = await takePort();
      await release();
      await writeHostConfig({ repos: ["acme/shop", "acme/web"], port });
      const site = `http://127.0.0.1:${port}`;
      const api = async (path: string, action?: object) => {
        const token = await readDashboardToken({ home });
        const headers = {
          authorization: `Bearer ${token.ok ? token.value : ""}`,
          ...(action === undefined ? {} : { origin: site, "content-type": "application/json" }),
        };
        const answer = await fetch(`${site}/api/issues/${path}`, {
          headers,
          ...(action === undefined ? {} : { method: "POST", body: JSON.stringify(action) }),
        });
        return { status: answer.status, body: (await answer.json()) as { state?: { specHash?: string }; error?: string } };
      };
      const answers: unknown[] = [];
      const specs: unknown[] = [];
      const merges: unknown[] = [];
      const github = fakeGitHub({
        scripts: { "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }] },
        configs: { "acme/web": null },
        onPoll: async (repo, polls) => {
          if (repo !== "acme/shop" || polls !== 1) return;
          specs.push(await api("acme/shop/7/spec").catch(String), await api("acme/web/7/spec").catch(String));
          merges.push(await api("acme/web/7/merge").catch(String), await api("acme/shop/7/merge").catch(String));
          for (const path of ["acme/web/7", "acme/shop/7"]) {
            merges.push(await api(`${path}/actions`, { kind: "merge", headSha: "a".repeat(40) }).catch(String));
          }
          const { body } = await api("acme/shop/7").catch(() => ({ body: { state: undefined } }));
          for (const path of ["acme/web/7", "acme/shop/7"]) {
            answers.push(await api(`${path}/actions`, { kind: "approve", specHash: body.state?.specHash ?? "" }).catch(String));
          }
        },
        until: (printed) =>
          answers.length > 0 && (printed.some((line) => line.includes("awaiting-pr-approval")) || !JSON.stringify(answers).includes('"build"')),
      });
      expect(await runStart(github.deps, OPTIONS)).toBe(0);
      expect(answers).toEqual([
        { status: 409, body: { error: "acme/web is not watched now, so nothing can be done there" } },
        { status: 200, body: { kind: "build", specHash: expect.any(String) } },
      ]);
      // Before its approval there is no pull request to merge.
      expect(merges).toEqual([
        { status: 500, body: { error: "acme/web is not watched now, so its pull requests cannot be read" } },
        { status: 404, body: { error: "Greenwright does not know this issue" } },
        { status: 409, body: { error: "acme/web is not watched now, so nothing can be done there" } },
        { status: 409, body: { error: "no pull request waits to be merged any more" } },
      ]);
      // The stand-in agents write no spec comment; that GitHub was asked is what counts here.
      expect(specs).toEqual([
        { status: 500, body: { error: "the spec comment is not on the issue any more: ask for changes to get a new one" } },
        { status: 500, body: { error: "acme/web is not watched now, so its specs cannot be read" } },
      ]);
      expect(github.printed).toContain("[acme/shop]   #7: approved from the dashboard [build]");
      expect(github.printed).toContain("[acme/shop]     #7: build → review → awaiting-pr-approval");
    });

    it("goes on without the output when that cannot be kept, and says so", async () => {
      const { port, release } = await takePort();
      await release();
      await writeHostConfig({ repos: ["acme/shop"], port });
      await writeFile(join(home, ".greenwright", "output"), "in the way");
      const github = fakeGitHub({ scripts: { "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }] } });
      expect(await runStart(github.deps, OPTIONS)).toBe(0);
      expect(github.printed.join("\n")).toMatch(/^! The dashboard shows no output of the runs: cannot keep the output of the runs in .+/m);
      expect(github.printed).toContain(`✓ The dashboard is on http://127.0.0.1:${port}; greenwright dashboard prints the address to open`);
    });

    it("is left out, with the reason, when its port is taken: watching goes on", async () => {
      const { port, release } = await takePort();
      try {
        await writeHostConfig({ repos: ["acme/shop"], port });
        const github = fakeGitHub({ scripts: { "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }] } });
        expect(await runStart(github.deps, OPTIONS)).toBe(0);
        expect(github.printed).toContain(
          `! No dashboard: port ${port} of this machine is in use by another program; watching goes on without it (dashboard.port in ~/.greenwright/config.yml changes the port)`,
        );
        expect(github.printed).toContain("[acme/shop] Watching");
      } finally {
        await release();
      }
    });
  });

  it("watches every repository the host config lists, in one process, and each line names its repository", async () => {
    const github = fakeGitHub({
      scripts: {
        "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }],
        "acme/web": [{ status: 200, body: [issue("acme/web", 3)], etag: '"w1"' }],
      },
      // A stop halfway would leave a run where it is.
      until: (printed) => printed.filter((line) => line.includes("→ awaiting-spec-approval")).length === 2,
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
    await writeHostConfig({ extra: MODELS });
    const requests: ProxiesRequest[] = [];
    let stopped = 0;
    const running = fakeProxies(() => (stopped += 1));
    const github = fakeGitHub({ scripts: { "acme/shop": [{ status: 200, body: [], etag: '"s1"' }], "acme/web": [{ status: 200, body: [], etag: '"w1"' }] } });

    const startProxies = async (request: ProxiesRequest) => (requests.push(request), { ok: true as const, value: running });
    expect(await runStart({ ...github.deps, env, startProxies }, OPTIONS)).toBe(0);
    expect(requests.map((request) => request.instance)).toEqual(["all"]);
    expect(stopped).toBe(1);
    expect(github.printed.filter((line) => line.includes("Model proxy and egress proxy running"))).toEqual([
      `✓ Model proxy and egress proxy running (${describeRuntime(running.runtime)})`,
    ]);
  });

  describe("while it runs", () => {
    it("watches a repository listed after it started from the next check, and stops watching one taken off", async () => {
      // What editing the host config answered, checked after start stopped (an
      // error thrown in the fake GitHub would only fail a poll).
      const edits: unknown[] = [];
      const github = fakeGitHub({
        scripts: {
          "acme/shop": [{ status: 200, body: [], etag: '"s1"' }],
          "acme/web": [{ status: 200, body: [], etag: '"w1"' }],
          "acme/blog": [{ status: 200, body: [issue("acme/blog", 5)], etag: '"b1"' }],
        },
        onPoll: async (repo, polls) => {
          if (repo === "acme/shop" && polls === 1) {
            // What greenwright repo add and repo remove do, while start runs.
            edits.push(await addRepoToHostConfig(CONFIG, "acme/blog", ["anthropic"], { home }));
            edits.push(await removeRepoFromHostConfig(CONFIG, "acme/web", { home }));
          }
        },
        until: (printed) =>
          printed.some((line) => line.startsWith("[acme/blog] + picked up: #5")) &&
          printed.includes("[acme/web] Stopped watching: no longer listed in ~/.greenwright/config.yml"),
      });

      expect(await runStart(github.deps, OPTIONS)).toBe(0);
      expect(edits).toEqual([
        { ok: true, value: { added: true } },
        { ok: true, value: { removed: true } },
      ]);
      expect(github.printed).toContain("[acme/blog] Watching");
      expect(github.printed).toContain(
        "[acme/blog] + picked up: #5 Issue 5 (by dana) https://github.com/acme/blog/issues/5 [intake]; label added by tara (triage)",
      );
      // Taken off: watched no more, and nothing else it says.
      const gone = github.printed.indexOf("[acme/web] Stopped watching: no longer listed in ~/.greenwright/config.yml");
      expect(github.printed.slice(gone + 1).some((line) => line.startsWith("[acme/web]"))).toBe(false);
    });

    it("tries a repository it cannot watch yet again at every check, saying why once, while the others go on", async () => {
      const github = fakeGitHub({
        scripts: {
          "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }],
          "acme/web": [{ status: 200, body: [issue("acme/web", 3)], etag: '"w1"' }],
        },
        configs: { "acme/web": null },
        onPoll: async (repo, polls) => {
          // Its onboarding pull request merged a while after start started.
          if (repo === "acme/shop" && polls === 5) github.configs["acme/web"] = DEFAULT_REPO_CONFIG;
        },
        until: (printed) => printed.some((line) => line.startsWith("[acme/web] + picked up: #3")),
      });

      expect(await runStart(github.deps, OPTIONS)).toBe(0);
      const web = github.printed.filter((line) => line.startsWith("[acme/web] "));
      expect(web.slice(0, 2)).toEqual([expect.stringMatching(/^\[acme\/web\] ✗ /), "[acme/web] ! Not watched yet: start tries again every 5 minutes"]);
      expect(web.filter((line) => line.startsWith("[acme/web] ✗ "))).toHaveLength(1);
      expect(web).toContain("[acme/web] Watching");
      expect(github.printed).toContain(
        "[acme/shop] + picked up: #7 Issue 7 (by dana) https://github.com/acme/shop/issues/7 [intake]; label added by tara (triage)",
      );
    });

    it("says once that the host config changed beyond its repositories, which a restart applies, and once that it cannot be read", async () => {
      // start's own checks of the host config: it sleeps a check's time (5 polls of a minute) between them.
      let checks = 0;
      let changeSeen: number | undefined;
      let brokenSeen: number | undefined;
      const path = join(home, ".greenwright", "config.yml");
      // Written whole, as an editor saves it, so start never reads half a file.
      const save = async (text: string) => {
        await writeFile(`${path}.new`, text);
        await rename(`${path}.new`, path);
      };
      const said = (start: string) => github.printed.some((line) => line.startsWith(start));
      const github = fakeGitHub({
        scripts: { "acme/shop": [{ status: 200, body: [], etag: '"s1"' }] },
        onPoll: async (repo, polls) => {
          if (repo !== "acme/shop") return;
          const text = await readFile(path, "utf8");
          if (polls === 2) await save(text.replace(/max_runtime_minutes: \d+/, "max_runtime_minutes: 30"));
          // Three more checks after the change was reported, then a config that cannot be read.
          if (changeSeen === undefined && said("! The host config changed")) changeSeen = checks;
          if (changeSeen !== undefined && brokenSeen === undefined && checks >= changeSeen + 3 && !text.includes("not: [valid"))
            await save(`${text}\nnot: [valid`);
          if (brokenSeen === undefined && said("! The host config cannot be read")) brokenSeen = checks;
        },
        // Three more checks after that was reported too, so each is shown to be said once.
        until: () => brokenSeen !== undefined && checks >= brokenSeen + 3,
      });
      await writeHostConfig({ repos: ["acme/shop"] });
      const sleep = async (ms: number) => {
        if (ms === OPTIONS.intervalMs * 5) checks += 1;
        await pause(ms);
      };
      github.deps = { ...github.deps, sleep };

      expect(await runStart(github.deps, OPTIONS)).toBe(0);
      expect(checks).toBeGreaterThanOrEqual(6);
      expect(github.printed.filter((line) => line.startsWith("! "))).toEqual([
        "! The host config changed beyond its repositories: restart greenwright start to apply that",
        expect.stringMatching(/^! The host config cannot be read now: .+; start keeps watching the repositories it has$/),
      ]);
    });

    it("says once that no repository is listed, and keeps waiting for one", async () => {
      await writeHostConfig({ repos: [] });
      const github = fakeGitHub({ scripts: {} });
      let sleeps = 0;
      const sleep = async () => {
        sleeps += 1;
        if (sleeps === 3) github.stop();
      };

      expect(await runStart({ ...github.deps, sleep }, OPTIONS)).toBe(0);
      expect(github.printed).toEqual([
        'Watching the repositories in ~/.greenwright/config.yml for issues labelled "wright" (Ctrl+C to stop)',
        "! No repository is listed in ~/.greenwright/config.yml: add one with greenwright repo add <owner/name>",
        "Stopped watching.",
      ]);
      expect(sleeps).toBe(3);
    });
  });

  describe("the cap on agent runs (limits.max_concurrent_runs)", () => {
    it("runs the agents of one issue at a time when the cap is 1: the other waits its turn, says so once, and runs when the slot is free", async () => {
      await writeHostConfig({ runs: 1 });
      let running = 0;
      let most = 0;
      // The repository whose issue got the slot first: its intake waits until released.
      let first: string | undefined;
      let release: (() => void) | undefined;
      const agents = createStubAgents({
        intake: async (issue) => {
          running += 1;
          most = Math.max(most, running);
          if (first === undefined) {
            first = issue.repo;
            await new Promise<void>((resolve) => (release = resolve));
          }
          running -= 1;
          return "actionable";
        },
      });
      const settled = (line: string) => / {4}#\d+: intake → baseline → spec-and-plan → awaiting-spec-approval$/.test(line);
      const github = fakeGitHub({
        scripts: {
          "acme/shop": [{ status: 200, body: [issue("acme/shop", 7)], etag: '"s1"' }],
          "acme/web": [{ status: 200, body: [issue("acme/web", 3)], etag: '"w1"' }],
        },
        // Once the other issue has said that it waits (or, without a cap, got past intake), the first one's intake ends.
        onPoll: async () => {
          if (release !== undefined && github.printed.some((line) => line.includes("waits for its turn") || settled(line))) release();
        },
        until: (printed) => printed.filter(settled).length === 2,
      });

      expect(await runStart({ ...github.deps, agents }, OPTIONS)).toBe(0);
      expect(most).toBe(1);
      const other = first === "acme/shop" ? { repo: "acme/web", issue: 3 } : { repo: "acme/shop", issue: 7 };
      expect(github.printed.filter((line) => line.includes("waits for its turn"))).toEqual([
        `[${other.repo}]     #${other.issue}: waits for its turn (1 of 1 run slots in use)`,
      ]);
      const waitingComments = github.comments.filter((comment) => comment.body.includes("Waiting for its turn"));
      expect(waitingComments.map(({ repo, issue }) => ({ repo, issue }))).toEqual([other]);
      expect(waitingComments[0]?.body).toContain("this machine runs the agents of 1 issue at a time, across every repository it serves");
      expect(github.printed).toContain(`[${other.repo}]     #${other.issue}: intake → baseline → spec-and-plan → awaiting-spec-approval`);
    });
  });
});
