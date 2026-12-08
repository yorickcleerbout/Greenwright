import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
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

describe("the builder's tools refuse, with an error the model can read", () => {
  it.each([
    ["a path that climbs out", "../outside.js", "not a path inside the repository"],
    ["an absolute path", "/etc/profile", "not a path inside the repository"],
    ["a path with ./", "./src/x.js", "not a path inside the repository"],
    ["a path with an empty segment", "src//x.js", "not a path inside the repository"],
    ["a backslash", "src\\x.js", "not a path inside the repository"],
    ["git's own files", ".git/hooks/pre-commit", "git's own files cannot be changed"],
    ["git's own files in another case", "lib/.GIT/config", "git's own files cannot be changed"],
    ["a folder", "src", "src is a folder"],
    ["a file inside a file", "package.json/x.js", "package.json is a file"],
  ])("%s", async (_description, path, error) => {
    const result = await tool("write_file", { path, content: "x\n" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain(error);
    expect(changes.size).toBe(0);
  });

  it("a file inside a file it wrote, and a file where it made a folder", async () => {
    await tool("write_file", { path: "lib/money.js", content: "x\n" });
    expect((await tool("write_file", { path: "lib/money.js/x.js", content: "x\n" })).text).toContain("lib/money.js is a file");
    expect((await tool("write_file", { path: "lib", content: "x\n" })).text).toContain("lib is a folder");
  });

  it("a link, or a path through one", async () => {
    const outside = await mkdtemp(join(tmpdir(), "greenwright-outside-"));
    try {
      // A junction on Windows, which needs no special rights; a symbolic link elsewhere.
      await symlink(outside, join(root, "src", "elsewhere"), "junction");
      expect((await tool("write_file", { path: "src/elsewhere/x.js", content: "x\n" })).text).toContain("src/elsewhere is a link");
      expect((await tool("delete_file", { path: "src/elsewhere" })).text).toContain("src/elsewhere is a link");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("more files than one commit may hold, and more content than one file may", async () => {
    for (let index = 0; index < 100; index += 1) {
      expect((await tool("write_file", { path: `gen/f${index}.js`, content: "x\n" })).isError).toBe(false);
    }
    expect(await tool("write_file", { path: "gen/f100.js", content: "x\n" })).toEqual({ isError: true, text: "At most 100 files may change in one commit." });
    expect((await tool("delete_file", { path: "package.json" })).text).toBe("At most 100 files may change in one commit.");
    expect((await tool("write_file", { path: "gen/f0.js", content: "y\n" })).isError).toBe(false);
    expect((await tool("write_file", { path: "gen/f1.js", content: "x".repeat(1_000_001) })).text).toBe("A file may hold at most 1000000 characters.");
  });
});

describe("the builder's tools also", () => {
  it.skipIf(process.platform === "win32")("keep an executable file executable", async () => {
    await writeFile(join(root, "build.sh"), "#!/bin/sh\n", { mode: 0o755 });
    await tool("edit_file", { path: "build.sh", old_text: "#!/bin/sh", new_text: "#!/bin/sh\nset -e" });
    expect(await listChanges(root, changes)).toEqual([{ path: "build.sh", mode: "100755", content: "#!/bin/sh\nset -e\n" }]);
  });

  it("still write when the run's reading budget is spent, so the builder can finish", async () => {
    const budget = { readLeft: 0 };
    expect(await runTool(root, "write_file", { path: "src/x.js", content: "x\n" }, budget, changes)).toEqual({ isError: false, text: "Wrote src/x.js." });
    expect((await runTool(root, "read_file", { path: "src/x.js" }, budget, changes)).isError).toBe(true);
  });
});
