import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readRegularFile } from "../src/index.js";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "greenwright-regular-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

/** Whether this account may make a symbolic link to a file (on Windows: an administrator, or Developer Mode). */
async function canLink(): Promise<boolean> {
  try {
    await writeFile(join(directory, "probe-target"), "x");
    await symlink(join(directory, "probe-target"), join(directory, "probe-link"), "file");
    return true;
  } catch {
    return false;
  }
}

describe("readRegularFile", () => {
  it("reads a regular file, and says when there is none, it is too large, or it is a folder", async () => {
    await writeFile(join(directory, "report.xml"), "<testsuites/>");
    await writeFile(join(directory, "big.xml"), "x".repeat(101));
    await mkdir(join(directory, "folder"));

    expect(await readRegularFile(join(directory, "report.xml"), 100)).toEqual({ kind: "read", text: "<testsuites/>" });
    expect(await readRegularFile(join(directory, "absent.xml"), 100)).toEqual({ kind: "missing" });
    expect(await readRegularFile(join(directory, "big.xml"), 100)).toEqual({ kind: "too-large", size: 101 });
    expect(await readRegularFile(join(directory, "folder"), 100)).toEqual({ kind: "not-regular" });
  });

  it("refuses a symbolic link, unread, even to a regular file", async (context) => {
    if (!(await canLink())) {
      context.skip();
    }
    await writeFile(join(directory, "host-secret"), "secret");
    await symlink(join(directory, "host-secret"), join(directory, "report.xml"), "file");
    expect(await readRegularFile(join(directory, "report.xml"), 100)).toEqual({ kind: "not-regular" });
  });
});
