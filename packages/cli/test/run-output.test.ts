import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { OutputKind } from "@greenwright/core";
import { isPrivate } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openRunOutput, type RunOutput, type RunOutputOptions } from "../src/run-output.js";

let home: string;
let time = 1_000;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-output-"));
  time = 1_000;
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

async function open(options: Partial<RunOutputOptions> = {}): Promise<RunOutput> {
  const opened = await openRunOutput({ home, now: () => (time += 1), ...options });
  if (!opened.ok) throw new Error(opened.error);
  return opened.value;
}
const folder = () => join(home, ".greenwright", "output");
const files = async () => (await readdir(folder()).catch(() => [])).sort();
const line = (text: string, kind: OutputKind = "note") => ({ kind, text });
const texts = (output: RunOutput, number = 7, after = 0) => output.read("acme/shop", number, after).lines.map(({ text }) => text);

describe("the output of the runs (ADR-0024)", () => {
  it("is given from any line on, with the time and the stage of each, whatever case the repository's name is in", async () => {
    const output = await open();
    output.add("Acme/Shop", 7, "spec", line("cloned"));
    output.add("Acme/Shop", 7, "spec", line("read src/cart.js", "read"));
    output.add("Acme/Shop", 7, "build", line("✓ adds up", "print"));
    output.add("Acme/Shop", 8, "spec", line("another issue"));
    expect(output.read("acme/shop", 7, 1)).toEqual({
      last: 3,
      lines: [
        { seq: 2, atMs: 1_002, stage: "spec", kind: "read", text: "read src/cart.js" },
        { seq: 3, atMs: 1_003, stage: "build", kind: "print", text: "✓ adds up" },
      ],
    });
    expect(output.read("acme/shop", 7, 3)).toEqual({ last: 3, lines: [] });
    expect(output.read("acme/shop", 9, 0)).toEqual({ last: 0, lines: [] });
    expect([output.latest("acme/shop", 7), output.latest("acme/shop", 9)]).toEqual(["✓ adds up", undefined]);
    output.close();
  });

  it("is still there after a restart, in files only their owner can read, and carries on after it", async () => {
    const before = await open();
    before.add("acme/shop", 7, "spec", line("cloned"));
    before.add("acme/shop", 7, "spec", line("planned"));
    before.close();
    expect(await files()).toEqual(["acme_shop_7.jsonl"]);
    expect(await isPrivate(folder(), "directory")).toBe(true);

    const after = await open();
    expect(texts(after)).toEqual(["cloned", "planned"]);
    after.add("acme/shop", 7, "build", line("building"));
    expect(after.read("acme/shop", 7, 2)).toMatchObject({ last: 3, lines: [{ seq: 3, text: "building" }] });
    after.close();
    expect(texts(await open())).toEqual(["cloned", "planned", "building"]);
  });

  it("is written while the run goes on, not only at the end", async () => {
    const output = await open();
    output.add("acme/shop", 7, "spec", line("cloned"));
    await expect.poll(files, { timeout: 3_000 }).toEqual(["acme_shop_7.jsonl"]);
    output.close();
  });

  it("keeps the last lines of each stage, so a stage that prints a lot pushes out no other, in memory and in the file", async () => {
    const output = await open({ maxLines: 3 });
    output.add("acme/shop", 7, "spec", line("planned"));
    for (let count = 1; count <= 1_000; count += 1) output.add("acme/shop", 7, "build", line(`test ${count}`, "print"));
    const kept = ["planned", "test 998", "test 999", "test 1000"];
    expect(texts(output)).toEqual(kept);
    expect(output.read("acme/shop", 7, 0).last).toBe(1_001);
    output.close();
    expect((await readFile(join(folder(), "acme_shop_7.jsonl"), "utf8").catch(() => "")).trimEnd().split("\n")).toHaveLength(4);
    expect(texts(await open({ maxLines: 3 }))).toEqual(kept);
  });

  it("keeps the issues that said something last, and deletes the files of the others", async () => {
    const output = await open({ maxIssues: 2 });
    for (const number of [1, 2, 3]) output.add("acme/shop", number, "spec", line(`issue ${number}`));
    output.add("acme/shop", 2, "spec", line("again"));
    output.add("acme/shop", 4, "spec", line("issue 4"));
    output.close();
    expect(await files()).toEqual(["acme_shop_2.jsonl", "acme_shop_4.jsonl"]);
    expect([1, 2, 3, 4].map((number) => texts(output, number).length)).toEqual([0, 2, 0, 1]);

    const reopened = await open({ maxIssues: 1 });
    expect(await files()).toEqual(["acme_shop_4.jsonl"]);
    reopened.close();
  });

  it("leaves out what it cannot read in a file, and files that are not its own", async () => {
    await mkdir(folder(), { recursive: true });
    const good = { seq: 4, atMs: 5, stage: "spec", kind: "note", text: "good" };
    const lines = [
      "not json",
      "null",
      { ...good, stage: "spec evil" },
      { ...good, kind: "x" },
      { ...good, text: 7 },
      { ...good, seq: "1" },
      good,
      { ...good, seq: 2, text: "older" },
    ];
    await writeFile(
      join(folder(), "acme_shop_7.jsonl"),
      lines.map((one) => (typeof one === "string" ? one : JSON.stringify(one))).join("\n") + '\n{"seq":5,"atMs":6,"stage":"sp',
    );
    await writeFile(join(folder(), "notes.txt"), "mine");
    const output = await open();
    expect(output.read("acme/shop", 7, 0)).toEqual({ last: 4, lines: [good] });
    // The next line goes on a line of its own, though the last write was cut off.
    output.add("acme/shop", 7, "spec", line("next"));
    output.close();
    expect(texts(await open())).toEqual(["good", "next"]);
    expect(await files()).toContain("notes.txt");
  });

  it("says why when the folder cannot be made", async () => {
    await writeFile(join(home, ".greenwright"), "a file");
    expect(await openRunOutput({ home })).toMatchObject({ ok: false, error: expect.stringContaining("cannot keep the output of the runs") });
  });
});
