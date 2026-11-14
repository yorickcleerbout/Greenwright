import { randomBytes } from "node:crypto";
import type { Result } from "./result.js";

/**
 * A fresh, unguessable state for one run of the manifest flow: 32 random
 * bytes (256 bits) from the operating system's cryptographic random source,
 * written in base64url, which only uses characters that are safe in URLs.
 */
export function createState(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Checks the URL GitHub sent the browser back to, and returns the code in it.
 *
 * Stub: refuses every callback.
 */
export function checkCallback(_url: URL, _expectedState: string): Result<string> {
  return { ok: false, error: "not implemented yet" };
}