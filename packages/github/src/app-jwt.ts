// Authenticating as the GitHub App itself: a short-lived JSON Web Token (JWT),
// signed with the App's private key. GitHub accepts it for a few minutes, and
// Greenwright uses it for one thing only: asking for installation tokens.
import type { Result } from "./result.js";

/**
 * A JWT that identifies the App to GitHub, signed with its private key.
 * `nowMs` is the current time in milliseconds; tests pass a fixed one.
 *
 * Stub: refuses to create a token.
 */
export function createAppJwt(_appId: number, _privateKeyPem: string, _nowMs: number = Date.now()): Result<string> {
  return { ok: false, error: "not implemented yet" };
}