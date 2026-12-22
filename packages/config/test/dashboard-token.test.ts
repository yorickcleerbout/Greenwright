import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePrivate } from "@greenwright/platform";
import { IS_WINDOWS, isPrivate, makeReadableByOthers } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureDashboardToken, readDashboardToken } from "../src/index.js";

let home: string;
let path: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-token-"));
  path = join(home, ".greenwright", "dashboard.token");
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

describe("the dashboard's token (ADR-0024)", () => {
  it("is made once, from 32 random bytes, private to its owner, and is the same from then on", async () => {
    expect(await readDashboardToken({ home })).toEqual({ ok: true, value: undefined });

    const made = await ensureDashboardToken({ home });
    expect(made).toEqual({ ok: true, value: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    expect(await isPrivate(path, "file")).toBe(true);
    expect(await ensureDashboardToken({ home })).toEqual(made);
    expect(await readDashboardToken({ home })).toEqual(made);

    // Deleting it is how it is replaced.
    await rm(path);
    const next = await ensureDashboardToken({ home });
    expect(next).toMatchObject({ ok: true });
    expect(next).not.toEqual(made);
  });

  it("is refused when others can read it, or when it is not one Greenwright made, without repeating it", async () => {
    await mkdir(join(home, ".greenwright"), { mode: 0o700 });
    await writeFile(path, "hunter2", { mode: 0o600 });
    if (IS_WINDOWS) await makePrivate(path, "file");
    const weak = await ensureDashboardToken({ home });
    expect(weak).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining("delete it") }] });
    expect(JSON.stringify(weak)).not.toContain("hunter2");
    // Never replaced behind its owner's back.
    expect(await readFile(path, "utf8")).toBe("hunter2");

    await rm(path);
    await ensureDashboardToken({ home });
    await makeReadableByOthers(path, "file");
    expect(await readDashboardToken({ home })).toMatchObject({ ok: false });
    expect(await ensureDashboardToken({ home })).toMatchObject({ ok: false });
  });
});
