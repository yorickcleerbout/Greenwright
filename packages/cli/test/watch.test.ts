import { generateKeyPairSync } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHostConfig, writeNewHostConfig, writeNewPrivateKey } from "@greenwright/config";
import { openStore } from "@greenwright/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runWatch, type WatchDeps } from "../src/watch.js";

/** A fresh RSA key for this test run, in memory. */
const { privateKey: PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const TOKEN = "ghs_123456_eyJ0ZXN0LW9ubHkiOiJub3QgYSByZWFsIHRva2VuIn0.test-only-signature";
const SHOP = { owner: "acme", name: "shop" };
const OPTIONS = { repo: SHOP, label: "wright", intervalMs: 60_000 };

const issue = (number: number, title = `Issue ${number}`) => ({
  number,
  title,
  html_url: `https://github.com/acme/shop/issues/${number}`,
  user: { login: "dana" },
});

/** A temporary home with the files `greenwright init` would have written. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-watch-"));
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

/** One scripted answer to the issue list: a status, a body (null for 304), and an ETag. */
type Answer = { status: number; body: unknown; etag?: string };

/**
 * A fake GitHub that hands out tokens and answers the issue list from a
 * script, one answer per poll. When the script runs out, it stops the watch,
 * as Ctrl+C would. `sleep` records every wait instead of waiting.
 */
function fakeWorld(script: Answer[]) {
  const printed: string[] = [];
  const sleeps: number[] = [];
  const ifNoneMatch: (string | null)[] = [];
  const controller = new AbortController();
  const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(body === null ? null : JSON.stringify(body), { status, headers });

  const deps: WatchDeps = {
    home,
    env: {},
    signal: controller.signal,
    print: (line) => printed.push(line),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    fetch: async (input, init) => {
      const url = String(input);
      if (url === "https://api.github.com/repos/acme/shop/installation") {
        return reply(200, { id: 4242, account: { login: "acme" } });
      }
      if (url === "https://api.github.com/app/installations/4242/access_tokens") {
        return reply(201, {
          token: TOKEN,
          expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
          permissions: { metadata: "read", issues: "read" },
          repository_selection: "selected",
          repositories: [{ name: "shop" }],
        });
      }
      if (url.startsWith("https://api.github.com/repos/acme/shop/issues?")) {
        const headers = new Headers(init?.headers);
        if (headers.get("authorization") !== `Bearer ${TOKEN}`) {
          return reply(401, { message: "Bad credentials" });
        }
        ifNoneMatch.push(headers.get("if-none-match"));
        const answer = script.shift();
        if (answer === undefined) {
          controller.abort();
          return reply(304, null);
        }
        return reply(answer.status, answer.body, answer.etag === undefined ? {} : { etag: answer.etag });
      }
      return reply(404, { message: "Not Found" });
    },
  };
  return { deps, printed, sleeps, ifNoneMatch };
}

describe("runWatch", () => {
  it("reports the issues labelled at the start, then new ones and ones that lose the label", async () => {
    const world = fakeWorld([
      { status: 200, body: [issue(7)], etag: '"e1"' },
      { status: 304, body: null },
      { status: 200, body: [issue(7), issue(9)], etag: '"e2"' },
      { status: 200, body: [issue(9)], etag: '"e3"' },
    ]);

    expect(await runWatch(world.deps, OPTIONS)).toBe(0);
    expect(world.printed).toEqual([
      'Watching acme/shop for issues labelled "wright" (Ctrl+C to stop)',
      "1 issue(s) labelled already",
      "  #7 Issue 7 (by dana) https://github.com/acme/shop/issues/7 [intake]",
      "+ labelled: #9 Issue 9 (by dana) https://github.com/acme/shop/issues/9 [intake]",
      "- no longer labelled: #7",
      "Stopped watching.",
    ]);
  });

  it("sends each answer's ETag with the next poll, and waits the interval between polls", async () => {
    const world = fakeWorld([
      { status: 200, body: [issue(7)], etag: '"e1"' },
      { status: 304, body: null },
    ]);

    await runWatch(world.deps, OPTIONS);
    expect(world.ifNoneMatch).toEqual([null, '"e1"', '"e1"']);
    expect(world.sleeps).toEqual([60_000, 60_000, 60_000]);
  });

  it("backs off after failures, doubling from a minute, and recovers", async () => {
    const world = fakeWorld([
      { status: 500, body: { message: "Server Error" } },
      { status: 500, body: { message: "Server Error" } },
      { status: 200, body: [], etag: '"e1"' },
    ]);

    expect(await runWatch(world.deps, { ...OPTIONS, intervalMs: 30_000 })).toBe(0);
    expect(world.sleeps).toEqual([60_000, 120_000, 30_000, 30_000]);
    expect(world.printed.filter((line) => line.startsWith("✗"))).toEqual([
      "✗ GitHub answered the issue list for acme/shop with HTTP 500; trying again in 60s",
      "✗ GitHub answered the issue list for acme/shop with HTTP 500; trying again in 120s",
    ]);
  });

  it("makes titles from GitHub safe to print", async () => {
    const world = fakeWorld([{ status: 200, body: [issue(7, "Fix\u001b[2J\u001b]52;c;ZXZpbA==\u0007 me")], etag: '"e1"' }]);

    await runWatch(world.deps, OPTIONS);
        expect(world.printed[2]).toBe("  #7 Fix\uFFFD[2J\uFFFD]52;c;ZXZpbA==\uFFFD me (by dana) https://github.com/acme/shop/issues/7 [intake]");
  });

  it("stops at once, without calling GitHub, when the setup is incomplete", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    const world = fakeWorld([]);

    expect(await runWatch(world.deps, OPTIONS)).toBe(1);
    expect(world.printed.join("\n")).toContain("run greenwright init first");
    expect(world.ifNoneMatch).toEqual([]);
  });
  
  it("remembers the issues it tracked, and their states, across restarts", async () => {
    await runWatch(fakeWorld([{ status: 200, body: [issue(7)], etag: '"e1"' }]).deps, OPTIONS);

    // Between two runs, the issue moves on (later steps will do this themselves).
    const opened = await openStore(join(home, ".greenwright", "state.db"));
    if (!opened.ok) throw new Error(opened.error);
    expect(opened.value.apply({ repo: "acme/shop", number: 7 }, { type: "intake.actionable" })).toMatchObject({ ok: true });
    opened.value.close();

    const second = fakeWorld([{ status: 200, body: [issue(7)], etag: '"e1"' }]);
    await runWatch(second.deps, OPTIONS);
    expect(second.printed[2]).toBe("  #7 Issue 7 (by dana) https://github.com/acme/shop/issues/7 [baseline]");
  });

  it("stops at once, without calling GitHub, when the store cannot be opened", async () => {
    await mkdir(join(home, ".greenwright", "state.db"));
    const world = fakeWorld([]);

    expect(await runWatch(world.deps, OPTIONS)).toBe(1);
    expect(world.printed.join("\n")).toContain("✗ Store:");
    expect(world.ifNoneMatch).toEqual([]);
  });
});