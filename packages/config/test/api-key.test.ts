import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePrivate } from "@greenwright/platform";
import { CAN_SYMLINK_FILES, IS_WINDOWS, makeReadableByOthers } from "@greenwright/platform/testing";
import { readAnthropicKey } from "../src/index.js";

const KEY = "sk-ant-test-only-not-a-real-key-0123456789";
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-api-key-"));
  await mkdir(join(home, ".greenwright"), { mode: 0o700 });
  if (IS_WINDOWS) {
    const privacy = await makePrivate(join(home, ".greenwright"), "directory");
    if (!privacy.ok) throw new Error(privacy.message);
  }
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/**
 * Writes ~/.greenwright/anthropic.key with `content` and `mode`: the mode on
 * Linux and macOS; on Windows, a private access control list when the mode
 * gives others nothing, else one that lets every account read the file.
 */
async function keyFile(content: string, mode = 0o600): Promise<string> {
  const path = join(home, ".greenwright", "anthropic.key");
  await writeFile(path, content, { mode });
  if (!IS_WINDOWS) {
    await chmod(path, mode);
  } else if ((mode & 0o077) === 0) {
    const privacy = await makePrivate(path, "file");
    if (!privacy.ok) throw new Error(privacy.message);
  } else {
    await makeReadableByOthers(path, "file");
  }
  return path;
}

describe("readAnthropicKey", () => {
  it("reads the key from ANTHROPIC_API_KEY", async () => {
    expect(await readAnthropicKey({ ANTHROPIC_API_KEY: KEY }, { home })).toEqual({ ok: true, value: { key: KEY, source: "environment" } });
  });

  it("reads the key file, without its final line break", async () => {
    await keyFile(`${KEY}\n`);
    expect(await readAnthropicKey({}, { home })).toEqual({ ok: true, value: { key: KEY, source: "file" } });
  });

  it("prefers the environment over the file", async () => {
    await keyFile("sk-ant-the-file-key-0123456789abcdef\n");
    expect(await readAnthropicKey({ ANTHROPIC_API_KEY: KEY }, { home })).toMatchObject({ ok: true, value: { source: "environment" } });
  });

  it("says where to put a key when there is none", async () => {
    expect(await readAnthropicKey({}, { home })).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("set ANTHROPIC_API_KEY, or save the key in") }],
    });
  });

  it.each([
    ["a file other users can read", async () => keyFile(`${KEY}\n`, 0o644), IS_WINDOWS ? "icacls" : "chmod 600"],
    ["a file with two lines", async () => keyFile(`${KEY}\nsecond line\n`), "does not contain an API key"],
    ["an empty file", async () => keyFile(""), "does not contain an API key"],
  ])("refuses %s", async (_description, prepare, message) => {
    await prepare();
    expect(await readAnthropicKey({}, { home })).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining(message) }] });
  });

  it.runIf(CAN_SYMLINK_FILES)("refuses a symbolic link, even to a well-protected key", async () => {
    const real = join(home, "real.key");
    await writeFile(real, `${KEY}\n`, { mode: 0o600 });
    const privacy = await makePrivate(real, "file");
    if (!privacy.ok) throw new Error(privacy.message);
    await symlink(real, join(home, ".greenwright", "anthropic.key"));
    expect(await readAnthropicKey({}, { home })).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining("symbolic link") }] });
  });

  it("refuses an environment value that is not a key, without repeating it", async () => {
    const result = await readAnthropicKey({ ANTHROPIC_API_KEY: "my key with spaces in it 123" }, { home });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain("my key with spaces");
  });
});
