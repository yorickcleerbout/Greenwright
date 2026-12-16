import { lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Manifest } from "@greenwright/policy";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyManifest } from "../src/apply-manifest.js";

let base: string;
let workspace: string;
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "greenwright-apply-"));
  workspace = join(base, "workspace");
  await mkdir(join(workspace, "src"), { recursive: true });
  await writeFile(join(workspace, "src", "cart.js"), "export const total = (cart) => cart.sum;\n");
  await writeFile(join(workspace, "src", "old.js"), "export const old = 1;\n");
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** Every file under the workspace with its content, folders marked with /. */
async function snapshot(folder = workspace, prefix = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const path = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      out[`${path}/`] = "";
      Object.assign(out, await snapshot(join(folder, entry.name), `${path}/`));
    } else {
      out[path] = await readFile(join(folder, entry.name), "utf8");
    }
  }
  return out;
}

const MANIFEST: Manifest = {
  message: "feat(green): SAVE10 takes 10% off",
  files: [
    { path: "src/cart.js", mode: "100644", content: "export const total = (cart) => cart.sum * 0.9;\n" },
    { path: "src/discount/codes.js", mode: "100644", content: "export const SAVE10 = 0.1;\n" },
    { path: "src/old.js", deleted: true },
  ],
};

describe("applyManifest", () => {
  it("writes, adds (with their folders) and deletes files, says what they held before, and can undo it all exactly", async () => {
    const original = await snapshot();
    const applied = await applyManifest(workspace, MANIFEST);

    expect(applied.ok && [...applied.value.before]).toEqual([
      ["src/cart.js", "export const total = (cart) => cart.sum;\n"],
      ["src/discount/codes.js", undefined],
      ["src/old.js", "export const old = 1;\n"],
    ]);
    expect(await snapshot()).toEqual({
      "src/": "",
      "src/cart.js": "export const total = (cart) => cart.sum * 0.9;\n",
      "src/discount/": "",
      "src/discount/codes.js": "export const SAVE10 = 0.1;\n",
    });

    if (applied.ok) await applied.value.undo();
    expect(await snapshot()).toEqual(original);
  });

  it.skipIf(process.platform === "win32")("gives each file its mode, and undo gives back the old one", async () => {
    const applied = await applyManifest(workspace, { message: "x", files: [{ path: "src/cart.js", mode: "100755", content: "#!/usr/bin/env node\n" }] });
    expect((await stat(join(workspace, "src", "cart.js"))).mode & 0o777).toBe(0o755);
    if (applied.ok) await applied.value.undo();
    expect((await stat(join(workspace, "src", "cart.js"))).mode & 0o111).toBe(0);
  });

  describe("refuses, and changes nothing, when", () => {
    it("a path goes through a link, which could lead anywhere on this machine", async () => {
      const outside = join(base, "outside");
      await mkdir(outside);
      // A junction on Windows, which needs no special rights; a symbolic link elsewhere.
      await symlink(outside, join(workspace, "src", "elsewhere"), "junction");
      const original = await snapshot(outside);

      expect(
        await applyManifest(workspace, {
          message: "x",
          files: [
            { path: "src/cart.js", mode: "100644", content: "changed\n" },
            { path: "src/elsewhere/x.js", mode: "100644", content: "x\n" },
          ],
        }),
      ).toEqual({
        ok: false,
        error: "src/elsewhere is a link in the workspace: Greenwright writes nothing through a link",
      });
      expect(await snapshot(outside)).toEqual(original);
      expect(await readFile(join(workspace, "src", "cart.js"), "utf8")).toBe("export const total = (cart) => cart.sum;\n");
    });

    it("a file would replace a folder, or a folder a file", async () => {
      const original = await snapshot();
      expect(await applyManifest(workspace, { message: "x", files: [{ path: "src", mode: "100644", content: "x\n" }] })).toEqual({
        ok: false,
        error: "src is not a regular file in the workspace",
      });
      expect(await applyManifest(workspace, { message: "x", files: [{ path: "src/cart.js/x.js", mode: "100644", content: "x\n" }] })).toEqual({
        ok: false,
        error: "src/cart.js is not a folder in the workspace",
      });
      expect(await snapshot()).toEqual(original);
    });

    it("a file to delete is not there", async () => {
      expect(await applyManifest(workspace, { message: "x", files: [{ path: "src/gone.js", deleted: true }] })).toEqual({
        ok: false,
        error: "src/gone.js cannot be deleted: it is not a file in the workspace",
      });
      expect((await lstat(join(workspace, "src", "old.js"))).isFile()).toBe(true);
    });
  });
});
