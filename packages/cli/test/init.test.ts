import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHostConfig } from "@greenwright/config";
import { isPrivate } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runInit, type InitDeps } from "../src/init.js";

/** A test-only key that only looks like one. */
const PEM = "-----BEGIN RSA PRIVATE KEY-----\nTEST-ONLY-NOT-A-REAL-KEY\n-----END RSA PRIVATE KEY-----\n";

/** What the fake GitHub API answers to the code exchange. */
const CREATED = {
  id: 123456,
  slug: "greenwright-acme",
  name: "Greenwright (acme)",
  html_url: "https://github.com/apps/greenwright-acme",
  owner: { login: "acme" },
  pem: PEM,
  webhook_secret: null,
  client_id: "Iv23liTestOnly0123",
};

/** A temporary home directory for each test, deleted afterwards. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-init-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/**
 * Test doubles for the outside world. The "browser" does what a person and
 * GitHub would: load the local page, read the state from its form, and come
 * back to the callback with a code. The fake API answers the exchange.
 */
function fakeWorld(env: Record<string, string> = {}) {
  const printed: string[] = [];
  const apiCalls: string[] = [];
  let browserVisits = 0;

  const deps: InitDeps = {
    home,
    env,
    print: (line) => printed.push(line),
    fetch: async (input) => {
      apiCalls.push(String(input));
      return new Response(JSON.stringify(CREATED), { status: 201 });
    },
    browser: async (url) => {
      browserVisits += 1;
      const page = await (await fetch(url)).text();
      const action = (/<form action="([^"]+)"/.exec(page)?.[1] ?? "").replaceAll("&amp;", "&");
      const state = new URL(action).searchParams.get("state") ?? "";
      await fetch(`${url}callback?code=abc123&state=${encodeURIComponent(state)}`);
    },
  };
  return { deps, printed, apiCalls, visits: () => browserVisits };
}

describe("runInit", () => {
  it("creates the App, saves its key and writes a host config that Greenwright accepts", async () => {
    const world = fakeWorld();
    expect(await runInit({ owner: { kind: "organization", name: "acme" }, login: "acme" }, world.deps)).toBe(0);

    const keyPath = join(home, ".greenwright", "app.pem");
    expect(await readFile(keyPath, "utf8")).toBe(PEM);
    expect(await isPrivate(keyPath, "file")).toBe(true);

    const config = parseHostConfig(await readFile(join(home, ".greenwright", "config.yml"), "utf8"));
    expect(config).toMatchObject({
      ok: true,
      // The client ID too: it names the App in its JWTs, as GitHub recommends.
      value: { github: { app_id: 123456, client_id: "Iv23liTestOnly0123", private_key_path: "~/.greenwright/app.pem" } },
    });

    expect(world.apiCalls).toEqual(["https://api.github.com/app-manifests/abc123/conversions"]);
    expect(world.printed).toContain(
      "Next: install the App on the repositories Greenwright may work on: https://github.com/apps/greenwright-acme/installations/new",
    );
  });

  it("saves the key where GREENWRIGHT_PRIVATE_KEY_PATH says, and records that path", async () => {
    const custom = join(home, "keys", "greenwright.pem");
    const world = fakeWorld({ GREENWRIGHT_PRIVATE_KEY_PATH: custom });
    expect(await runInit({ owner: { kind: "user" }, login: "yorick" }, world.deps)).toBe(0);

    expect(await readFile(custom, "utf8")).toBe(PEM);
    const config = parseHostConfig(await readFile(join(home, ".greenwright", "config.yml"), "utf8"));
    expect(config).toMatchObject({ ok: true, value: { github: { private_key_path: custom } } });
  });

  it.each([
    ["a host config", "config.yml"],
    ["a private key", "app.pem"],
  ])("stops before creating an App when %s already exists", async (_description, file) => {
    await mkdir(join(home, ".greenwright"));
    await writeFile(join(home, ".greenwright", file), "already here");
    const world = fakeWorld();

    expect(await runInit({ owner: { kind: "user" }, login: "yorick" }, world.deps)).toBe(1);
    expect(world.visits()).toBe(0);
    expect(world.apiCalls).toEqual([]);
    expect(world.printed.join("\n")).toContain("already exists");
  });
});
