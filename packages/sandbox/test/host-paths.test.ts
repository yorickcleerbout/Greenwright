import { describe, expect, it } from "vitest";
import { hostPathFrom, runtimePath } from "../src/index.js";

describe("runtimePath", () => {
  it.each(["linux", "darwin"] as const)("keeps a path as it is on %s, where the runtime sees the same paths", (platform) => {
    expect(runtimePath("/Users/yorick/.greenwright/runs/7f3a9c/workspace", platform)).toEqual({
      ok: true,
      value: "/Users/yorick/.greenwright/runs/7f3a9c/workspace",
    });
  });

  it("finds a Windows drive under /mnt in Podman's machine", () => {
    expect(runtimePath("C:\\Users\\Yoric\\.greenwright\\runs\\7f3a9c", "win32")).toEqual({ ok: true, value: "/mnt/c/Users/Yoric/.greenwright/runs/7f3a9c" });
    expect(runtimePath("E:\\Development\\Greenwright\\", "win32")).toEqual({ ok: true, value: "/mnt/e/Development/Greenwright" });
  });

  it("keeps the folder names Windows gives users and short paths: spaces, accents and ~", () => {
    expect(runtimePath("C:\\Users\\Jan Peeters\\AppData\\Local\\Temp\\greenwright-x", "win32")).toMatchObject({
      value: "/mnt/c/Users/Jan Peeters/AppData/Local/Temp/greenwright-x",
    });
    expect(runtimePath("C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\g", "win32")).toMatchObject({ value: "/mnt/c/Users/RUNNER~1/AppData/Local/Temp/g" });
    expect(runtimePath("C:\\Users\\Zoë\\work", "win32")).toMatchObject({ value: "/mnt/c/Users/Zoë/work" });
  });

  it.each([
    ["a network share", "\\\\fileserver\\share\\repo"],
    ["a relative path", "repo\\src"],
    ['a ".." segment', "C:\\Users\\Yoric\\..\\Administrator"],
    ["an empty folder name", "C:\\Users\\\\Yoric"],
    ["a comma, which would end the --mount option", "C:\\Users\\Yoric\\a,target=\\etc"],
    ["a double quote", 'C:\\Users\\Yoric\\"x'],
  ])("refuses %s on Windows", (_description, path) => {
    expect(runtimePath(path, "win32")).toMatchObject({ ok: false });
  });

  it("refuses an unsafe path on every platform, after translating it", () => {
    expect(runtimePath("/home/yorick/a,b", "linux")).toMatchObject({ ok: false });
  });
});

describe("hostPathFrom", () => {
  it("turns a runtime path back into the Windows path it came from", () => {
    expect(hostPathFrom("/mnt/c/Users/Yoric/x", "win32")).toBe("C:\\Users\\Yoric\\x");
  });

  it("leaves paths alone elsewhere", () => {
    expect(hostPathFrom("/mnt/c/Users/Yoric/x", "linux")).toBe("/mnt/c/Users/Yoric/x");
  });
});
