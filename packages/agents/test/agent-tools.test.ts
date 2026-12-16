import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TOOLS, runTool } from "../src/sandbox/agent-loop.mjs";

/** A repository as the sandbox sees it at /workspace, in a temporary folder. */
let root: string;
/** A folder next to it, outside the repository. */
let outside: string;
beforeEach(async () => {
  const base = await mkdtemp(join(tmpdir(), "greenwright-tools-"));
  root = join(base, "workspace");
  outside = join(base, "outside");
  await mkdir(join(root, "src", "lib"), { recursive: true });
  await mkdir(join(root, ".git"), { recursive: true });
  await mkdir(join(root, "node_modules", "left-pad"), { recursive: true });
  await mkdir(outside);
  await writeFile(join(root, "package.json"), '{ "name": "shop" }\n');
  await writeFile(join(root, "src", "cart.js"), "export function total(cart) {\n  return cart.sum;\n}\n// TODO: discounts\n");
  await writeFile(join(root, "src", "lib", "money.js"), "export const CURRENCY = 'EUR';\n");
  await writeFile(join(root, ".git", "config"), "[core]\n");
  await writeFile(join(root, "node_modules", "left-pad", "index.js"), "// TODO: pad\n");
  await writeFile(join(root, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
  await writeFile(join(outside, "secret.txt"), "TODO: not yours\n");
});
afterEach(async () => {
  await rm(join(root, ".."), { recursive: true, force: true });
});

/** Runs `name` with a reading budget of `left` characters. */
const tool = (name: string, input: unknown, left = 100_000) => runTool(root, name, input, { readLeft: left });

describe("the agent's tools", () => {
  it("are three, all of them only reading: list_files, read_file and search", () => {
    expect(TOOLS.map((definition) => definition.name)).toEqual(["list_files", "read_file", "search"]);
    for (const definition of TOOLS) {
      expect(definition.input_schema).toMatchObject({ type: "object", additionalProperties: false });
    }
  });

  describe("list_files", () => {
    it("lists a folder, folders marked with /, without git's own folder", async () => {
      expect(await tool("list_files", {})).toEqual({ isError: false, text: "logo.png\nnode_modules/\npackage.json\nsrc/" });
      expect(await tool("list_files", { path: "src" })).toEqual({ isError: false, text: "cart.js\nlib/" });
    });
  });

  describe("read_file", () => {
    it("reads a file with line numbers", async () => {
      expect(await tool("read_file", { path: "src/cart.js" })).toEqual({
        isError: false,
        text: "1\texport function total(cart) {\n2\t  return cart.sum;\n3\t}\n4\t// TODO: discounts",
      });
    });

    it("reads the lines asked for", async () => {
      expect(await tool("read_file", { path: "src/cart.js", start_line: 2, end_line: 3 })).toEqual({ isError: false, text: "2\t  return cart.sum;\n3\t}" });
    });

    it("cuts a long file, and says where to go on", async () => {
      const long = Array.from({ length: 2000 }, (_value, index) => `const line${index} = ${index};`).join("\n");
      await writeFile(join(root, "src", "long.js"), long);
      const result = await tool("read_file", { path: "src/long.js" });
      expect(result.text.length).toBeLessThan(21_000);
      expect(result.text).toMatch(/\n\(The file goes on: read it again from line \d+\.\)$/);
    });
  });

  describe("search", () => {
    it("finds text in files, ignoring case, outside git and node_modules", async () => {
      expect(await tool("search", { text: "todo" })).toEqual({ isError: false, text: "src/cart.js:4: // TODO: discounts" });
      expect(await tool("search", { text: "eur", path: "src/lib" })).toEqual({ isError: false, text: "src/lib/money.js:1: export const CURRENCY = 'EUR';" });
    });

    it("says when nothing matches", async () => {
      expect(await tool("search", { text: "refund" })).toEqual({ isError: false, text: "No matches." });
    });
  });

  it("counts what it reads, and stops when the run's reading budget is spent", async () => {
    const budget = { readLeft: 60 };
    expect((await runTool(root, "read_file", { path: "src/cart.js" }, budget)).isError).toBe(false);
    expect(budget.readLeft).toBeLessThanOrEqual(0);
    expect(await runTool(root, "read_file", { path: "package.json" }, budget)).toEqual({
      isError: true,
      text: "The reading limit for this run is reached. Answer with what you know now.",
    });
  });

  describe("refuses, with an error the model can read", () => {
    it.each([
      ["a path outside the repository", "read_file", { path: "../outside/secret.txt" }, "outside the repository"],
      ["an absolute path outside the repository", "read_file", { path: "/etc/passwd" }, "outside the repository"],
      ["git's own files", "read_file", { path: ".git/config" }, "git's own files are not readable"],
      ["a file that is not there", "read_file", { path: "src/refund.js" }, "no such file"],
      ["a folder, to read", "read_file", { path: "src" }, "is a folder"],
      ["a file, to list", "list_files", { path: "package.json" }, "is not a folder"],
      ["a binary file", "read_file", { path: "logo.png" }, "binary"],
      ["an empty search", "search", { text: "" }, "text to search for"],
      ["input that does not fit the tool", "read_file", { file: "src/cart.js" }, "path"],
      ["a tool that does not exist", "write_file", { path: "x" }, "no tool named write_file"],
    ])("%s", async (_description, name, input, error) => {
      const result = await tool(name, input);
      expect(result.isError).toBe(true);
      expect(result.text).toContain(error);
    });

    it("a link that leads out of the repository", async () => {
      // A junction on Windows, which needs no special rights; a symbolic link elsewhere.
      await symlink(outside, join(root, "src", "elsewhere"), "junction");
      const result = await tool("read_file", { path: "src/elsewhere/secret.txt" });
      expect(result).toEqual({ isError: true, text: expect.stringContaining("outside the repository") });
      expect((await tool("search", { text: "not yours" })).text).toBe("No matches.");
    });
  });
});
