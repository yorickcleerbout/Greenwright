import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readPrivateKey } from "../src/index.js";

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

/** Writes a file into the test's directory with exactly the given permissions. */
async function keyFile(name: string, content: string, mode: number): Promise<string> {
  const path = join(dir, name);
  await writeFile(path, content);
  // A separate chmod, because the mode passed to writeFile is reduced by the
  // process umask; chmod sets exactly what the test asks for.
  await chmod(path, mode);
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
});