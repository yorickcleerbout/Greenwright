import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPrivate } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addRepoToHostConfig, readHostConfig, removeRepoFromHostConfig, renderHostConfig, writeNewHostConfig } from "../src/index.js";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-host-config-"));
  await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }), { home });
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("addRepoToHostConfig", () => {
  it("lists the repository in the file, which stays private and valid", async () => {
    expect(await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home })).toEqual({
      ok: true,
      value: { added: true },
    });

    const config = await readHostConfig("~/.greenwright/config.yml", { home });
    expect(config.ok && config.value.repos).toEqual({ "acme/shop": { allowed_providers: ["anthropic"] } });
    expect(await isPrivate(join(home, ".greenwright", "config.yml"), "file")).toBe(true);
  });

  it("leaves no temporary file behind", async () => {
    await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home });
    expect(await readdir(join(home, ".greenwright"))).toEqual(["config.yml"]);
  });

  it("does not touch the file for a repository that is listed already", async () => {
    await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home });
    const before = await readFile(join(home, ".greenwright", "config.yml"), "utf8");

    expect(await addRepoToHostConfig("~/.greenwright/config.yml", "Acme/Shop", ["anthropic"], { home })).toEqual({
      ok: true,
      value: { added: false },
    });
    expect(await readFile(join(home, ".greenwright", "config.yml"), "utf8")).toBe(before);
  });

  it("says to run init when there is no host config", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    expect(await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home })).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("run greenwright init first") }],
    });
  });
});

describe("removeRepoFromHostConfig", () => {
  it("takes the repository out of the file, which stays private and valid, with no temporary file left; a second time changes nothing", async () => {
    await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home });
    await addRepoToHostConfig("~/.greenwright/config.yml", "acme/billing", ["anthropic"], { home });

    expect(await removeRepoFromHostConfig("~/.greenwright/config.yml", "Acme/Shop", { home })).toEqual({ ok: true, value: { removed: true } });
    const config = await readHostConfig("~/.greenwright/config.yml", { home });
    expect(config.ok && config.value.repos).toEqual({ "acme/billing": { allowed_providers: ["anthropic"] } });
    expect(await isPrivate(join(home, ".greenwright", "config.yml"), "file")).toBe(true);
    expect(await readdir(join(home, ".greenwright"))).toEqual(["config.yml"]);

    const before = await readFile(join(home, ".greenwright", "config.yml"), "utf8");
    expect(await removeRepoFromHostConfig("~/.greenwright/config.yml", "acme/shop", { home })).toEqual({ ok: true, value: { removed: false } });
    expect(await readFile(join(home, ".greenwright", "config.yml"), "utf8")).toBe(before);
  });

  it("says to run init when there is no host config", async () => {
    await rm(join(home, ".greenwright", "config.yml"));
    expect(await removeRepoFromHostConfig("~/.greenwright/config.yml", "acme/shop", { home })).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("run greenwright init first") }],
    });
  });
});
