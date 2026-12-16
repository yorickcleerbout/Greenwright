// Making a new file or directory private, the same promise on every platform
// (ADR-0015): only the user running Greenwright can read or change it. On
// Linux and macOS through permission bits, on Windows through its access
// control list.
import { chmod } from "node:fs/promises";
import type { PrivacyResult } from "./acl.js";
import { execFileProcess, restrictToUser, type Exec } from "./windows.js";

/** Which platform to act for, and how to run Windows' tools; tests pass both. */
export interface PlatformOptions {
  readonly platform?: NodeJS.Platform;
  readonly exec?: Exec;
}

/**
 * Makes `path` private to the current user: mode 600 for a file and 700 for
 * a directory on Linux and macOS; on Windows, an access control list for the
 * user only, inheriting nothing. Meant for what Greenwright has just created.
 * Never throws.
 */
export async function makePrivate(path: string, kind: "file" | "directory", options: PlatformOptions = {}): Promise<PrivacyResult> {
  if ((options.platform ?? process.platform) === "win32") {
    return restrictToUser(path, kind, options.exec ?? execFileProcess);
  }
  try {
    await chmod(path, kind === "file" ? 0o600 : 0o700);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: `cannot make ${path} private: ${error instanceof Error ? error.message : String(error)}` };
  }
}
