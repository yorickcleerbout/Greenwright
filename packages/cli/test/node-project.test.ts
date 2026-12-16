import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAN_SYMLINK_FILES } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectNodeProject } from "../src/node-project.js";

let workspace: string;
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "greenwright-project-"));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

/** Writes `files` (name to content) into the workspace. */
async function withFiles(files: Record<string, string>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(workspace, name), content);
  }
}

const PACKAGE = JSON.stringify({ name: "shop", scripts: { test: "vitest run" } });

describe("detectNodeProject", () => {
  it.each([
    ["package-lock.json", "npm"],
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
  ])("finds the package manager from %s", async (lockfile, manager) => {
    await withFiles({ "package.json": PACKAGE, [lockfile]: "{}" });
    expect(await detectNodeProject(workspace)).toEqual({ ok: true, value: { manager, files: ["package.json", lockfile], hasTestScript: true } });
  });

  it("says whether there is a test script", async () => {
    await withFiles({ "package.json": JSON.stringify({ name: "shop" }), "package-lock.json": "{}" });
    expect(await detectNodeProject(workspace)).toMatchObject({ ok: true, value: { hasTestScript: false } });
  });

  it.each([
    ["no package.json", {}, "no package.json at the repository's root"],
    ["no lockfile", { "package.json": PACKAGE }, "there is no lockfile"],
    ["two lockfiles", { "package.json": PACKAGE, "package-lock.json": "{}", "yarn.lock": "" }, "more than one lockfile (package-lock.json, yarn.lock)"],
    ["a package.json that is not JSON", { "package.json": "{ name: shop", "package-lock.json": "{}" }, "package.json is not valid JSON"],
    ["an npm workspace", { "package.json": JSON.stringify({ workspaces: ["packages/*"] }), "package-lock.json": "{}" }, "a workspace of several packages"],
    ["a pnpm workspace", { "package.json": PACKAGE, "pnpm-lock.yaml": "", "pnpm-workspace.yaml": "packages: []" }, "a workspace of several packages"],
    ["Yarn 2 or later", { "package.json": PACKAGE, "yarn.lock": "", ".yarnrc.yml": "nodeLinker: pnp" }, "Yarn 2 or later"],
  ])("refuses %s, and says why", async (_description, files, reason) => {
    await withFiles(files);
    expect(await detectNodeProject(workspace)).toEqual({ ok: false, error: expect.stringContaining(reason) });
  });

  it("refuses a lockfile that is a folder", async () => {
    await withFiles({ "package.json": PACKAGE });
    await mkdir(join(workspace, "package-lock.json"));
    expect(await detectNodeProject(workspace)).toEqual({ ok: false, error: "package-lock.json at the repository's root is not a regular file" });
  });

  it.runIf(CAN_SYMLINK_FILES)("refuses a manifest that is a symbolic link, which could point anywhere on the host", async () => {
    await writeFile(join(workspace, "elsewhere.json"), PACKAGE);
    await symlink(join(workspace, "elsewhere.json"), join(workspace, "package.json"));
    expect(await detectNodeProject(workspace)).toEqual({ ok: false, error: expect.stringContaining("symbolic link") });
  });
});
