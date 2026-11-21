// Helpers for tests in every package: the same intent ("this file is private",
// "make this readable by others") with each platform's own mechanism, so one
// test means the same thing on Linux, macOS and Windows (ADR-0015).
import { execFile } from "node:child_process";
import { chmod, stat } from "node:fs/promises";
import { checkWindowsPrivate } from "./windows.js";

/** True on Windows, where tests use access control lists instead of permission bits. */
export const IS_WINDOWS = process.platform === "win32";

/** Whether `path` is private by this platform's rule: no permission bits for others, or a private access control list. */
export async function isPrivate(path: string, kind: "file" | "directory"): Promise<boolean> {
  if (IS_WINDOWS) {
    return (await checkWindowsPrivate(path, kind)).ok;
  }
  const mode = (await stat(path)).mode;
  return (mode & 0o077) === 0;
}

/** Opens `path` to every account on the machine: mode 644 (a directory: 777), or a grant to Everyone (S-1-1-0). */
export async function makeReadableByOthers(path: string, kind: "file" | "directory"): Promise<void> {
  if (!IS_WINDOWS) {
    await chmod(path, kind === "file" ? 0o644 : 0o777);
    return;
  }
  const rights = kind === "directory" ? "(OI)(CI)M" : "R";
  await new Promise<void>((resolve, reject) => {
    execFile("icacls", [path, "/grant", `*S-1-1-0:${rights}`], { windowsHide: true }, (error) => (error === null ? resolve() : reject(error)));
  });
}

/** The hint every "not private" message ends with on this platform. */
export const FIX_HINT = IS_WINDOWS ? "icacls" : "chmod";