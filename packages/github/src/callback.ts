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

/** Checks the URL GitHub sent the browser back to, and returns the code in it. */
export function checkCallback(url: URL, expectedState: string): Result<string> {
  if (url.searchParams.get("state") !== expectedState) {
    return { ok: false, error: "the state does not match this run of greenwright init" };
  }
  return { ok: true, value: url.searchParams.get("code") ?? "" };
}