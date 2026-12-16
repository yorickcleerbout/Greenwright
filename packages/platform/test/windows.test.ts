import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACL_SCRIPT, checkWindowsPrivate, encodeCommand, readAcl, restrictToUser, type Exec } from "../src/index.js";

const USER = "S-1-5-21-1004336348-1177238915-682003330-1001";
const PATH = "C:\\Users\\Yoric\\.greenwright\\app.pem";

/** A report as the script prints it, for a list that inherits from its folder (a new file). */
const INHERITED = JSON.stringify({
  user: USER,
  owner: USER,
  protected: false,
  rules: [
    { sid: USER, type: "Allow" },
    { sid: "S-1-5-32-545", type: "Allow" },
  ],
});
const PRIVATE = JSON.stringify({ user: USER, owner: USER, protected: true, rules: [{ sid: USER, type: "Allow" }] });

/** A fake Windows: PowerShell answers with `reports` in turn, icacls with `icaclsExit`. Records every call. */
function fakeWindows(reports: readonly string[], icaclsExit = 0) {
  const calls: { file: string; args: readonly string[]; env: Readonly<Record<string, string>> }[] = [];
  let next = 0;
  const exec: Exec = async (file, args, env) => {
    calls.push({ file, args, env });
    if (file === "powershell.exe") {
      return { ok: true, value: { exitCode: 0, stdout: `${reports[Math.min(next++, reports.length - 1)] ?? ""}\r\n`, stderr: "" } };
    }
    return { ok: true, value: { exitCode: icaclsExit, stdout: icaclsExit === 0 ? "processed file" : "Access is denied.", stderr: "" } };
  };
  return { exec, calls };
}

describe("readAcl", () => {
  it("runs the encoded script, and hands it the path only through the environment", async () => {
    const windows = fakeWindows([PRIVATE]);
    expect(await readAcl(PATH, windows.exec)).toMatchObject({ ok: true, value: { user: USER, protected: true } });

    const [call] = windows.calls;
    expect(call?.file).toBe("powershell.exe");
    expect(call?.args).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodeCommand(ACL_SCRIPT)]);
    expect(call?.env).toEqual({ GREENWRIGHT_ACL_PATH: PATH });
    expect(JSON.stringify(call?.args)).not.toContain("Yoric");
  });

  it("encodes the script as UTF-16LE in base64, as PowerShell expects", () => {
    expect(Buffer.from(encodeCommand(ACL_SCRIPT), "base64").toString("utf16le")).toBe(ACL_SCRIPT);
    expect(ACL_SCRIPT).toContain("$env:GREENWRIGHT_ACL_PATH");
  });

  it("uses .NET only, no cmdlets, so a PowerShell 7 module path in the environment cannot break it", () => {
    // Started from PowerShell 7, Windows PowerShell inherits PSModulePath and
    // then fails to load its own modules, such as the one with Get-Acl.
    for (const cmdlet of ["Get-Acl", "Get-Item", "ConvertTo-Json", "Write-Output", "Write-Error"]) {
      expect(ACL_SCRIPT).not.toContain(cmdlet);
    }
    expect(ACL_SCRIPT).toContain("GetAccessControl");
  });

  it("reports PowerShell's own error message, as plain text", async () => {
    const exec: Exec = async () => ({ ok: true, value: { exitCode: 1, stdout: "", stderr: "Could not find file 'C:\\missing.pem'.\r\n" } });
    expect(await readAcl(PATH, exec)).toEqual({ ok: false, message: `cannot read the permissions of ${PATH}: Could not find file 'C:\\missing.pem'.` });
  });

  it("reports an answer it cannot read, rather than guessing", async () => {
    expect(await readAcl(PATH, fakeWindows(["not json"]).exec)).toMatchObject({ ok: false, message: expect.stringContaining("unexpected answer") });
  });
});

describe("restrictToUser", () => {
  it("removes inherited entries, grants the user full control, and checks the result", async () => {
    const windows = fakeWindows([INHERITED, PRIVATE]);
    expect(await restrictToUser(PATH, "file", windows.exec)).toEqual({ ok: true });
    expect(windows.calls.map((call) => [call.file, ...call.args].slice(0, 5))).toEqual([
      ["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy"],
      ["icacls", PATH, "/inheritance:r", "/grant:r", `*${USER}:F`],
      ["powershell.exe", "-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy"],
    ]);
  });

  it("passes the user's access on to what is created in a directory", async () => {
    const windows = fakeWindows([INHERITED, PRIVATE]);
    await restrictToUser("C:\\Users\\Yoric\\.greenwright", "directory", windows.exec);
    expect(windows.calls[1]?.args.at(-1)).toBe(`*${USER}:(OI)(CI)F`);
  });

  it("reports a list that is still not private afterwards", async () => {
    const windows = fakeWindows([INHERITED, INHERITED]);
    expect(await restrictToUser(PATH, "file", windows.exec)).toMatchObject({ ok: false, message: expect.stringContaining("inherits permissions") });
  });

  it("reports icacls refusing", async () => {
    const windows = fakeWindows([INHERITED], 5);
    expect(await restrictToUser(PATH, "file", windows.exec)).toEqual({ ok: false, message: `cannot make ${PATH} private: Access is denied.` });
  });
});

describe("checkWindowsPrivate", () => {
  it("judges the list it read", async () => {
    expect(await checkWindowsPrivate(PATH, "file", fakeWindows([PRIVATE]).exec)).toEqual({ ok: true });
    expect(await checkWindowsPrivate(PATH, "file", fakeWindows([INHERITED]).exec)).toMatchObject({ ok: false });
  });
});

// On Windows itself, the same functions against real files and the real tools.
describe.runIf(process.platform === "win32")("on Windows", () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "greenwright-acl-"));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it("finds a new file not private, since it inherits its folder's permissions", async () => {
    const file = join(directory, "secret.txt");
    await writeFile(file, "secret");
    expect(await checkWindowsPrivate(file, "file")).toMatchObject({ ok: false });
  });

  it("makes a file private, and then finds it so", async () => {
    const file = join(directory, "secret.txt");
    await writeFile(file, "secret");
    expect(await restrictToUser(file, "file")).toEqual({ ok: true });
    expect(await checkWindowsPrivate(file, "file")).toEqual({ ok: true });
  });

  it("makes a directory private", async () => {
    expect(await restrictToUser(directory, "directory")).toEqual({ ok: true });
    expect(await checkWindowsPrivate(directory, "directory")).toEqual({ ok: true });
  });
});
