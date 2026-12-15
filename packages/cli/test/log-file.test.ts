import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isPrivate } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openLogFile } from "../src/log-file.js";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-log-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

const at = (iso: string) => () => new Date(iso);

describe("openLogFile", () => {
  it("appends every line with its time, to a file only its owner can read, in a folder it creates", async () => {
    const opened = await openLogFile("~/logs/watch.log", { home, now: at("2026-12-15T10:41:00.000Z") });
    expect(opened).toMatchObject({ ok: true });
    if (!opened.ok) return;
    opened.value.write("Watching acme/shop for issues labelled \"wright\"");
    // A line of several lines gets the time on each, so every line can be searched by it.
    opened.value.write("Usage:\n  greenwright watch --repo <owner/name>");
    opened.value.close();

    const path = join(home, "logs", "watch.log");
    expect(await readFile(path, "utf8")).toBe(
      [
        '2026-12-15T10:41:00.000Z Watching acme/shop for issues labelled "wright"',
        "2026-12-15T10:41:00.000Z Usage:",
        "2026-12-15T10:41:00.000Z   greenwright watch --repo <owner/name>",
        "",
      ].join("\n"),
    );
    expect(await isPrivate(path, "file")).toBe(true);

    // Opened again, it carries on after what is there.
    const again = await openLogFile("~/logs/watch.log", { home, now: at("2026-12-15T11:00:00.000Z") });
    if (!again.ok) throw new Error(again.error);
    again.value.write("Stopped watching.");
    again.value.close();
    expect((await readFile(path, "utf8")).split("\n").at(-2)).toBe("2026-12-15T11:00:00.000Z Stopped watching.");
  });

  it("sets a full log aside as <file>.1 when it opens, keeping one older file, so the log never fills the disk", async () => {
    const path = join(home, "watch.log");
    await writeFile(join(home, "watch.log.1"), "the oldest\n");
    await writeFile(path, "x".repeat(2000));
    const opened = await openLogFile(path, { home, now: at("2026-12-15T10:41:00.000Z"), maxBytes: 1000 });
    expect(opened).toMatchObject({ ok: true });
    if (!opened.ok) return;
    opened.value.write("a fresh start");
    opened.value.close();

    expect((await readdir(home)).sort()).toEqual(["watch.log", "watch.log.1"]);
    expect(await readFile(join(home, "watch.log.1"), "utf8")).toBe("x".repeat(2000));
    expect(await readFile(path, "utf8")).toBe("2026-12-15T10:41:00.000Z a fresh start\n");
  });

  it("says why when the log cannot be opened, rather than run without one", async () => {
    await writeFile(join(home, "a-file"), "");
    const opened = await openLogFile(join(home, "a-file", "watch.log"), { home });
    expect(opened).toMatchObject({ ok: false, error: expect.stringContaining("cannot open the log") });
  });
});
