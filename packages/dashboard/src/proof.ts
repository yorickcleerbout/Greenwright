// How the dashboard's server shows that it knows the token without telling it.
import { createHmac, createHash, timingSafeEqual } from "node:crypto";

/** What a nonce looks like: 32 random bytes in base64url. */
export const NONCE = /^[A-Za-z0-9_-]{43}$/;

/** The answer to `nonce` that only someone who knows `token` can give. It says nothing about the token itself. */
export function proofFor(token: string, nonce: string): string {
  return createHmac("sha256", token).update(`greenwright dashboard ${nonce}`, "utf8").digest("base64url");
}

/**
 * Whether two secrets are the same, in a time that does not depend on where
 * they differ. Hashed first: timingSafeEqual needs equal lengths, and a
 * length would be told otherwise.
 */
export function sameSecret(given: string, expected: string): boolean {
  const hash = (text: string) => createHash("sha256").update(text, "utf8").digest();
  return timingSafeEqual(hash(given), hash(expected));
}
