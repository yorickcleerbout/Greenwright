import { randomBytes, timingSafeEqual } from "node:crypto";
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
 * The temporary code is placed in an API path (/app-manifests/{code}/conversions),
 * so it may only contain characters that cannot change that path.
 */
export const MANIFEST_CODE = /^[A-Za-z0-9_-]{1,128}$/;

/** Checks the URL GitHub sent the browser back to, and returns the code in it. */
export function checkCallback(url: URL, expectedState: string): Result<string> {
  // getAll, not get: a URL like ?code=a&code=b must be refused, not quietly
  // reduced to its first value.
  const states = url.searchParams.getAll("state");
  const codes = url.searchParams.getAll("code");

  const [state] = states;
  if (states.length !== 1 || state === undefined || !sameSecret(state, expectedState)) {
    return { ok: false, error: "the state does not match this run of greenwright init" };
  }

  const [code] = codes;
  if (codes.length !== 1 || code === undefined || !MANIFEST_CODE.test(code)) {
    return { ok: false, error: "GitHub's callback did not contain a valid code" };
  }

  return { ok: true, value: code };
}

/**
 * Compares two secrets in constant time. An ordinary === stops at the first
 * different character, so its run time can reveal how much of a guess was
 * right. timingSafeEqual always compares every byte. (Lengths may differ,
 * and timingSafeEqual needs equal lengths; a length is not a secret.)
 */
function sameSecret(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
