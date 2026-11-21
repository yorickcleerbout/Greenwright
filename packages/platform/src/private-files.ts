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
 * Makes `path` private to the current user.
 *
 * Stub: changes nothing.
 */
export async function makePrivate(_path: string, _kind: "file" | "directory", _options: PlatformOptions = {}): Promise<PrivacyResult> {
  return { ok: false, message: "not implemented yet" };
}