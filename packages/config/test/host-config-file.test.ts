import fc from "fast-check";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPrivate } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseHostConfig, privateKeyPathFrom, readHostConfig, renderHostConfig, writeNewHostConfig } from "../src/index.js";

describe("renderHostConfig", () => {
  it("writes a complete host config that parseHostConfig accepts", () => {
    const text = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });
    expect(parseHostConfig(text)).toEqual({
      ok: true,
      value: {
        version: 1,
        github: { app_id: 123456, private_key_path: "~/.greenwright/app.pem" },
        limits: { max_tokens_per_issue: 3_000_000, max_cost_usd_per_issue: 40, max_runtime_minutes: 90 },
        gates: { spec_approval: true },
        tdd: { enforce: "strict" },
        policy: { protected_paths: [] },
        repos: {},
      },
    });
  });

  it("keeps any key path exactly as given, whatever characters it contains", () => {
    fc.assert(
      fc.property(fc.string({ unit: "grapheme", minLength: 1 }), (privateKeyPath) => {
        const parsed = parseHostConfig(renderHostConfig({ appId: 1, privateKeyPath }));
        expect(parsed).toMatchObject({ ok: true, value: { github: { private_key_path: privateKeyPath } } });
      }),
    );
  });
});

describe("writeNewHostConfig", () => {
  /** A fresh, empty temporary directory for each test, deleted afterwards. */
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "greenwright-config-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const text = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });

  it('saves the config for its owner only, and expands "~/"', async () => {
    const path = join(dir, ".greenwright", "config.yml");
    expect(await writeNewHostConfig("~/.greenwright/config.yml", text, { home: dir })).toEqual({ ok: true, value: path });
    expect(await readFile(path, "utf8")).toBe(text);
    expect(await isPrivate(path, "file")).toBe(true);
  });

  it("never overwrites an existing config", async () => {
    const path = join(dir, "config.yml");
    await writeFile(path, "the old config");
    expect(await writeNewHostConfig(path, text)).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("never overwrites") }],
    });
    expect(await readFile(path, "utf8")).toBe("the old config");
  });

  it("refuses to write a config that would not be accepted back", async () => {
    const path = join(dir, "config.yml");
    expect(await writeNewHostConfig(path, "version: 2\n")).toMatchObject({ ok: false });
    await expect(stat(path)).rejects.toThrow();
  });
});

describe("privateKeyPathFrom", () => {
  it("uses GREENWRIGHT_PRIVATE_KEY_PATH when it is set", () => {
    expect(privateKeyPathFrom({ GREENWRIGHT_PRIVATE_KEY_PATH: "/srv/keys/app.pem" }, "~/.greenwright/app.pem")).toBe(
      "/srv/keys/app.pem",
    );
  });

  it.each([
    ["unset", {}],
    ["empty", { GREENWRIGHT_PRIVATE_KEY_PATH: "" }],
  ])("uses the configured path when the variable is %s", (_description, env) => {
    expect(privateKeyPathFrom(env, "~/.greenwright/app.pem")).toBe("~/.greenwright/app.pem");
  });
});

describe("readHostConfig", () => {
  /** A fresh, empty temporary directory for each test, deleted afterwards. */
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "greenwright-config-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("reads back the config that init wrote", async () => {
    const text = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });
    await writeNewHostConfig("~/.greenwright/config.yml", text, { home: dir });

    expect(await readHostConfig("~/.greenwright/config.yml", { home: dir })).toEqual(parseHostConfig(text));
  });

  it("says to run init when there is no config yet", async () => {
    expect(await readHostConfig("~/.greenwright/config.yml", { home: dir })).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("run greenwright init first") }],
    });
  });

  it("reports what is wrong in a config that does not validate", async () => {
    await writeFile(join(dir, "config.yml"), "version: 2\n");
    // arrayContaining: the file has several problems; this test is about one of them.
    expect(await readHostConfig(join(dir, "config.yml"))).toMatchObject({
      ok: false,
      errors: expect.arrayContaining([expect.objectContaining({ path: "version" })]),
    });
  });
});