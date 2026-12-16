import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { makePrivate, type Exec } from "../src/index.js";

const USER = "S-1-5-21-1004336348-1177238915-682003330-1001";

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "greenwright-private-"));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe("makePrivate", () => {
  it.skipIf(process.platform === "win32")("gives a file mode 600 and a directory mode 700 on Linux and macOS", async () => {
    const file = join(directory, "secret.txt");
    await writeFile(file, "secret", { mode: 0o644 });
    const folder = join(directory, "folder");
    await mkdir(folder, { mode: 0o755 });

    expect(await makePrivate(file, "file")).toEqual({ ok: true });
    expect(await makePrivate(folder, "directory")).toEqual({ ok: true });
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
  });

  it("uses the access control list on Windows", async () => {
    const calls: string[] = [];
    const reports = [
      { user: USER, owner: USER, protected: false, rules: [{ sid: USER, type: "Allow" }] },
      { user: USER, owner: USER, protected: true, rules: [{ sid: USER, type: "Allow" }] },
    ];
    const exec: Exec = async (file, args) => {
      calls.push(file);
      return { ok: true, value: { exitCode: 0, stdout: file === "icacls" ? "" : JSON.stringify(reports.shift()), stderr: "" } };
    };
    expect(await makePrivate("C:\\Users\\Yoric\\.greenwright\\app.pem", "file", { platform: "win32", exec })).toEqual({ ok: true });
    expect(calls).toEqual(["powershell.exe", "icacls", "powershell.exe"]);
  });

  it("reports a file it cannot change", async () => {
    expect(await makePrivate(join(directory, "missing.txt"), "file", { platform: "linux" })).toMatchObject({ ok: false });
  });
});
