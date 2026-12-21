import { mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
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

describe("replacing the host config while another program has it open", () => {
  /** A rename the system refuses with `code` the first `times` times, as Windows does while another program has the file open. */
  function refusing(code: string, times: number) {
    let attempts = 0;
    const flaky = async (from: string, to: string) => {
      attempts += 1;
      if (attempts <= times) throw Object.assign(new Error(`${code}: operation not permitted, rename '${from}' -> '${to}'`), { code });
      await rename(from, to);
    };
    return { rename: flaky, attempts: () => attempts };
  }

  it.each(["EPERM", "EACCES", "EBUSY"])("tries again when the rename is refused with %s for a moment, and then replaces the file", async (code) => {
    const flaky = refusing(code, 2);
    expect(await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home, rename: flaky.rename })).toEqual({
      ok: true,
      value: { added: true },
    });
    expect(flaky.attempts()).toBe(3);
    const config = await readHostConfig("~/.greenwright/config.yml", { home });
    expect(config.ok && config.value.repos).toEqual({ "acme/shop": { allowed_providers: ["anthropic"] } });
    expect(await readdir(join(home, ".greenwright"))).toEqual(["config.yml"]);

    const again = refusing(code, 1);
    expect(await removeRepoFromHostConfig("~/.greenwright/config.yml", "acme/shop", { home, rename: again.rename })).toEqual({
      ok: true,
      value: { removed: true },
    });
    expect(again.attempts()).toBe(2);
  });

  it("keeps trying for about ten seconds, as long as a virus scanner may hold a new file, then gives up, says why, and leaves the file as it was", async () => {
    const before = await readFile(join(home, ".greenwright", "config.yml"), "utf8");
    const flaky = refusing("EBUSY", 100);
    // The waits, recorded instead of waited.
    const waits: number[] = [];
    const sleep = async (ms: number) => {
      waits.push(ms);
    };
    expect(await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home, rename: flaky.rename, sleep })).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("config.yml") }],
    });
    expect(waits).toEqual([50, 100, 200, 400, 800, 1600, 3200, 3200]);
    expect(flaky.attempts()).toBe(9);
    expect(await readFile(join(home, ".greenwright", "config.yml"), "utf8")).toBe(before);
    expect(await readdir(join(home, ".greenwright"))).toEqual(["config.yml"]);
  });

  it("does not try again when the refusal is of another kind", async () => {
    const flaky = refusing("EXDEV", 100);
    expect(await addRepoToHostConfig("~/.greenwright/config.yml", "acme/shop", ["anthropic"], { home, rename: flaky.rename })).toMatchObject({ ok: false });
    expect(flaky.attempts()).toBe(1);
  });
});
