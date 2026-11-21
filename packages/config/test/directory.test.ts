import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePrivate } from "@greenwright/platform";
import { IS_WINDOWS, makeReadableByOthers } from "@greenwright/platform/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkPrivateDirectory } from "../src/index.js";

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-dir-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/**
 * Creates ~/.greenwright with exactly `mode` (mkdir's mode is reduced by the
 * umask, so chmod after). On Windows, which has no modes: a private access
 * control list when the mode gives others nothing, else one open to everyone.
 */
async function makeDirectory(mode: number): Promise<void> {
  const path = join(home, ".greenwright");
  await mkdir(path);
  if (!IS_WINDOWS) {
    await chmod(path, mode);
  } else if ((mode & 0o077) === 0) {
    const privacy = await makePrivate(path, "directory");
    if (!privacy.ok) throw new Error(privacy.message);
  } else {
    await makeReadableByOthers(path, "directory");
  }
}

describe("checkPrivateDirectory", () => {
  it("finds nothing wrong with a directory only its owner can use", async () => {
    await makeDirectory(0o700);
    expect(await checkPrivateDirectory("~/.greenwright", { home })).toEqual([]);
  });

  it.each([
    ["writable by the group", 0o770],
    ["writable by everyone", 0o777],
  ])("refuses a directory %s, and says how to fix it", async (_description, mode) => {
    await makeDirectory(mode);
    expect(await checkPrivateDirectory("~/.greenwright", { home })).toEqual([
      { level: "error", message: expect.stringContaining(IS_WINDOWS ? `icacls "${join(home, ".greenwright")}"` : `chmod 700 ${join(home, ".greenwright")}`) },
    ]);
  });

  // Listing versus changing, and user ids, are Linux and macOS ideas; on
  // Windows any access for others is refused (tested in @greenwright/platform).
  it.skipIf(IS_WINDOWS)("warns about a directory others can list", async () => {
    await makeDirectory(0o755);
    expect(await checkPrivateDirectory("~/.greenwright", { home })).toEqual([
      { level: "warning", message: expect.stringContaining("mode 755") },
    ]);
  });

  it.skipIf(IS_WINDOWS)("refuses a directory that belongs to another user", async () => {
    await makeDirectory(0o700);
    const someoneElse = (process.getuid?.() ?? 1000) + 1;
    expect(await checkPrivateDirectory("~/.greenwright", { home, uid: someoneElse })).toEqual([
      { level: "error", message: "~/.greenwright belongs to another user" },
    ]);
  });

  it("refuses a symbolic link, even to a private directory", async () => {
    await mkdir(join(home, "elsewhere"), { mode: 0o700 });
    // On Windows a junction: a link to a directory that needs no privilege.
    await symlink(join(home, "elsewhere"), join(home, ".greenwright"), IS_WINDOWS ? "junction" : undefined);
    expect(await checkPrivateDirectory("~/.greenwright", { home })).toEqual([
      { level: "error", message: expect.stringContaining("symbolic link") },
    ]);
  });

  it("refuses a file where the directory should be", async () => {
    await writeFile(join(home, ".greenwright"), "");
    expect(await checkPrivateDirectory("~/.greenwright", { home })).toEqual([
      { level: "error", message: "~/.greenwright is not a directory" },
    ]);
  });

  it("says to run init when the directory does not exist", async () => {
    expect(await checkPrivateDirectory("~/.greenwright", { home })).toEqual([
      { level: "error", message: "~/.greenwright does not exist; run greenwright init first" },
    ]);
  });
});