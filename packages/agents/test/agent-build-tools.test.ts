import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BUILD_TOOLS, createChanges, listChanges, runTool } from "../src/sandbox/agent-loop.mjs";

/** A repository as the builder's sandbox sees it at /workspace, in a temporary folder. */
let root: string;
let changes: ReturnType<typeof createChanges>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "greenwright-build-tools-"));
  await mkdir(join(root, "src"));
  await writeFile(join(root, "package.json"), '{ "name": "shop" }\n');
  await writeFile(join(root, "src", "cart.js"), "export function total(cart) {\n  return cart.sum;\n}\n");
  changes = createChanges();
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Runs `name` as the builder does: with the run's changes. */
const tool = (name: string, input: unknown) => runTool(root, name, input, { readLeft: 100_000 }, changes);

describe("the builder's tools", () => {
  it("are three more, write_file, edit_file and delete_file, each taking exactly its input, and only for the builder", async () => {
    expect(BUILD_TOOLS.map((definition) => definition.name)).toEqual(["write_file", "edit_file", "delete_file"]);
    for (const definition of BUILD_TOOLS) {
      expect(definition.input_schema).toMatchObject({ type: "object", additionalProperties: false });
    }
    // Without changes to record them in, an agent only reads.
    expect(await runTool(root, "write_file", { path: "x.js", content: "" }, { readLeft: 100_000 })).toEqual({
      isError: true,
      text: "There is no tool named write_file.",
    });
  });

  it("write a file in memory only: the disk stays as it was, and the reading tools see the new file", async () => {
    expect(await tool("write_file", { path: "src/discount.js", content: "export const SAVE10 = 0.1;\n" })).toEqual({
      isError: false,
      text: "Wrote src/discount.js.",
    });
    expect(await readdir(join(root, "src"))).toEqual(["cart.js"]);
    expect(await tool("read_file", { path: "src/discount.js" })).toEqual({ isError: false, text: "1\texport const SAVE10 = 0.1;" });
    expect(await tool("list_files", { path: "src" })).toEqual({ isError: false, text: "cart.js\ndiscount.js" });
    expect(await listChanges(root, changes)).toEqual([{ path: "src/discount.js", mode: "100644", content: "export const SAVE10 = 0.1;\n" }]);
  });

  it("make folders as needed, which the listing shows", async () => {
    await tool("write_file", { path: "test/cart.test.js", content: "test('total');\n" });
    expect(await tool("list_files", {})).toEqual({ isError: false, text: "package.json\nsrc/\ntest/" });
    expect(await tool("list_files", { path: "test" })).toEqual({ isError: false, text: "cart.test.js" });
  });

  it("edit one piece of a file, which must appear exactly once", async () => {
    expect(await tool("edit_file", { path: "src/cart.js", old_text: "cart.sum", new_text: "cart.sum * 0.9" })).toEqual({
      isError: false,
      text: "Edited src/cart.js.",
    });
    expect((await tool("read_file", { path: "src/cart.js", start_line: 2, end_line: 2 })).text).toBe("2\t  return cart.sum * 0.9;");

    expect(await tool("edit_file", { path: "src/cart.js", old_text: "discount", new_text: "x" })).toEqual({
      isError: true,
      text: "old_text appears 0 times in src/cart.js; it must appear exactly once. Read the file and give more of it.",
    });
    expect((await tool("edit_file", { path: "src/cart.js", old_text: "t", new_text: "x" })).isError).toBe(true);
    expect(await listChanges(root, changes)).toEqual([
      { path: "src/cart.js", mode: "100644", content: "export function total(cart) {\n  return cart.sum * 0.9;\n}\n" },
    ]);
  });

  it("delete a file: it is gone for the reading tools, and listed as deleted", async () => {
    expect(await tool("delete_file", { path: "src/cart.js" })).toEqual({ isError: false, text: "Deleted src/cart.js." });
    expect(await tool("list_files", { path: "src" })).toEqual({ isError: false, text: "(empty)" });
    expect((await tool("read_file", { path: "src/cart.js" })).isError).toBe(true);
    expect(await tool("search", { text: "total" })).toEqual({ isError: false, text: "No matches." });
    expect(await listChanges(root, changes)).toEqual([{ path: "src/cart.js", deleted: true }]);
  });

  it("forget a file that only these changes wrote, when it is deleted", async () => {
    await tool("write_file", { path: "src/tmp.js", content: "x\n" });
    expect(await tool("delete_file", { path: "src/tmp.js" })).toEqual({ isError: false, text: "Deleted src/tmp.js." });
    expect(await listChanges(root, changes)).toEqual([]);
    expect((await tool("delete_file", { path: "src/tmp.js" })).isError).toBe(true);
  });

  it("let search find the text as the changes left it", async () => {
    await tool("edit_file", { path: "src/cart.js", old_text: "cart.sum", new_text: "cart.subtotal" });
    await tool("write_file", { path: "src/discount.js", content: "// subtotal minus the discount\n" });
    expect(await tool("search", { text: "subtotal" })).toEqual({
      isError: false,
      text: "src/cart.js:2: return cart.subtotal;\nsrc/discount.js:1: // subtotal minus the discount",
    });
    expect(await tool("search", { text: "cart.sum" })).toEqual({ isError: false, text: "No matches." });
  });

  it("leave out a file written back exactly as it was", async () => {
    await tool("edit_file", { path: "src/cart.js", old_text: "sum", new_text: "total" });
    expect((await tool("edit_file", { path: "src/cart.js", old_text: "cart.total", new_text: "cart.sum" })).isError).toBe(false);
    expect(await listChanges(root, changes)).toEqual([]);
  });
});
