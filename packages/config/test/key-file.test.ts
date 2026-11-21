import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePrivate } from "@greenwright/platform";
import { CAN_SYMLINK_FILES, IS_WINDOWS, isPrivate, makeReadableByOthers } from "@greenwright/platform/testing";
import { readPrivateKey, writeNewPrivateKey } from "../src/index.js";

/** Looks like a GitHub App key to the checks; it is not a real key. */
const PEM = "-----BEGIN RSA PRIVATE KEY-----\nTEST-ONLY-NOT-A-REAL-KEY\n-----END RSA PRIVATE KEY-----\n";

/** A fresh, empty temporary directory for each test, deleted afterwards. */
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "greenwright-key-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * Writes a file into the test's directory with exactly the given permissions:
 * the mode itself on Linux and macOS; on Windows, which has no modes, a private
 * access control list when the mode gives others nothing, else one that lets
 * every account read the file.
 */
async function keyFile(name: string, content: string, mode: number): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, content);
  if (!IS_WINDOWS) {
    // A separate chmod, because the mode passed to writeFile is reduced by the
    // process umask; chmod sets exactly what the test asks for.
    await chmod(path, mode);
  } else if ((mode & 0o077) === 0) {
    const privacy = await makePrivate(path, "file");
    if (!privacy.ok) throw new Error(privacy.message);
  } else {
    await makeReadableByOthers(path, "file");
  }
  return path;
}

describe("readPrivateKey", () => {
  it("rejects a file that does not exist", async () => {
    expect(await readPrivateKey(join(dir, "missing.pem"))).toMatchObject({
      ok: false,
      errors: [{ path: "github.private_key_path" }],
    });
  });

  it("reads a key file that only its owner can read", async () => {
    const path = await keyFile("app.pem", PEM, 0o600);
    expect(await readPrivateKey(path)).toEqual({ ok: true, value: PEM });
  });

  describe("resolves the configured path", () => {
    it('expands "~/" to the home directory', async () => {
      await mkdir(join(dir, ".greenwright"));
      await keyFile(".greenwright/app.pem", PEM, 0o600);
      expect(await readPrivateKey("~/.greenwright/app.pem", { home: dir })).toEqual({ ok: true, value: PEM });
    });

    it.each(["app.pem", "./app.pem", "~bob/app.pem"])("refuses %j, which is not absolute", async (configured) => {
      expect(await readPrivateKey(configured, { home: dir })).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining("must be an absolute path") }],
      });
    });
  });

  describe("refuses a key other users could read or own", () => {
    it.each([0o640, 0o644, 0o604, 0o660, 0o666].map((mode) => [mode.toString(8), mode] as const))(
      "mode %s",
      async (_octal, mode) => {
        const path = await keyFile("app.pem", PEM, mode);
        expect(await readPrivateKey(path)).toMatchObject({
          ok: false,
          errors: [{ message: expect.stringContaining(IS_WINDOWS ? `icacls "${path}"` : `chmod 600 ${path}`) }],
        });
      },
    );

    // Modes and user ids are Linux and macOS ideas; on Windows, the access
    // control list covers both, and is tested in @greenwright/platform.
    it.skipIf(IS_WINDOWS)("accepts a read-only key (mode 400)", async () => {
      const path = await keyFile("app.pem", PEM, 0o400);
      expect(await readPrivateKey(path)).toEqual({ ok: true, value: PEM });
    });

    it.skipIf(IS_WINDOWS)("refuses a key that belongs to another user", async () => {
      const path = await keyFile("app.pem", PEM, 0o600);
      const someoneElse = (process.getuid?.() ?? 0) + 1;
      expect(await readPrivateKey(path, { uid: someoneElse })).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining("belongs to another user") }],
      });
    });
  });

  describe("only reads a plain file", () => {
    it.runIf(CAN_SYMLINK_FILES)("refuses a symbolic link, even to a well-protected key", async () => {
      const target = await keyFile("real.pem", PEM, 0o600);
      const link = join(dir, "app.pem");
      await symlink(target, link);
      expect(await readPrivateKey(link)).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining("symbolic link") }],
      });
    });

    it("refuses a directory", async () => {
      const path = join(dir, "app.pem");
      await mkdir(path);
      expect(await readPrivateKey(path)).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining("not a regular file") }],
      });
    });
  });

  describe("only accepts something that looks like a private key", () => {
    it("refuses a file larger than 16 KB without reading it", async () => {
      const path = await keyFile("app.pem", PEM + "x".repeat(16_384), 0o600);
      expect(await readPrivateKey(path)).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining("too large") }],
      });
    });

    it.each([
      ["a public key", "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n"],
      ["a certificate", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"],
      ["an empty file", ""],
    ])("refuses %s", async (_description, content) => {
      const path = await keyFile("app.pem", content, 0o600);
      expect(await readPrivateKey(path)).toMatchObject({
        ok: false,
        errors: [{ message: expect.stringContaining("does not contain a PEM private key") }],
      });
    });

    it("accepts a key in PKCS#8 form", async () => {
      const pkcs8 = "-----BEGIN PRIVATE KEY-----\nTEST-ONLY\n-----END PRIVATE KEY-----\n";
      const path = await keyFile("app.pem", pkcs8, 0o600);
      expect(await readPrivateKey(path)).toEqual({ ok: true, value: pkcs8 });
    });
  });
});

describe("writeNewPrivateKey", () => {
  it("saves the key so that only its owner can read it, and readPrivateKey accepts it", async () => {
    const path = join(dir, "app.pem");
    expect(await writeNewPrivateKey(path, PEM)).toEqual({ ok: true, value: path });

    expect(await isPrivate(path, "file")).toBe(true);
    expect(await readPrivateKey(path)).toEqual({ ok: true, value: PEM });
  });

  it('creates a missing directory for its owner only, and expands "~/"', async () => {
    expect(await writeNewPrivateKey("~/.greenwright/app.pem", PEM, { home: dir })).toEqual({
      ok: true,
      value: join(dir, ".greenwright", "app.pem"),
    });
    expect(await isPrivate(join(dir, ".greenwright"), "directory")).toBe(true);
  });

  it("never overwrites an existing key", async () => {
    const path = await keyFile("app.pem", "the old key", 0o600);
    expect(await writeNewPrivateKey(path, PEM)).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("never overwrites") }],
    });
    expect(await readFile(path, "utf8")).toBe("the old key");
  });

  it.runIf(CAN_SYMLINK_FILES)("refuses a symbolic link, even one pointing nowhere, and creates nothing", async () => {
    const link = join(dir, "app.pem");
    const target = join(dir, "somewhere-else.pem");
    await symlink(target, link);

    expect(await writeNewPrivateKey(link, PEM)).toMatchObject({ ok: false });
    await expect(stat(target)).rejects.toThrow();
  });

  it("refuses content that is not a private key, and writes nothing", async () => {
    const path = join(dir, "app.pem");
    expect(await writeNewPrivateKey(path, "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n")).toMatchObject({
      ok: false,
    });
    await expect(stat(path)).rejects.toThrow();
  });

  it("refuses a relative path", async () => {
    expect(await writeNewPrivateKey("app.pem", PEM, { home: dir })).toMatchObject({
      ok: false,
      errors: [{ message: expect.stringContaining("must be an absolute path") }],
    });
  });
});