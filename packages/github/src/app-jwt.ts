// Authenticating as the GitHub App itself: a short-lived JSON Web Token (JWT),
// signed with the App's private key. GitHub accepts it for a few minutes, and
// Greenwright uses it for one thing only: asking for installation tokens.
import { createPrivateKey, sign } from "node:crypto";
import type { Result } from "./result.js";

/** Issued 60 seconds in the past, as GitHub recommends, in case this machine's clock runs fast. */
const BACKDATE_SECONDS = 60;

/**
 * Valid for 9 minutes from now. GitHub allows at most 10; the minute of margin
 * covers a clock that runs ahead of GitHub's, which would otherwise push the
 * expiry past GitHub's limit and get the token refused.
 */
const LIFETIME_SECONDS = 9 * 60;

/**
 * A JWT that identifies the App to GitHub, signed with its private key.
 * `nowMs` is the current time in milliseconds; tests pass a fixed one.
 */
export function createAppJwt(appId: number, privateKeyPem: string, nowMs: number = Date.now()): Result<string> {
  const key = createPrivateKey(privateKeyPem);
  const now = Math.floor(nowMs / 1000);

  // A JWT is three base64url parts joined by dots: header.payload.signature.
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = base64url(
    JSON.stringify({
      iat: now - BACKDATE_SECONDS,
      exp: now + LIFETIME_SECONDS,
      // The issuer: which App this is. GitHub uses it to find the public key.
      iss: String(appId),
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = sign("sha256", Buffer.from(signingInput), key).toString("base64url");

  return { ok: true, value: `${signingInput}.${signature}` };
}

/** base64url: base64 with "-" and "_" instead of "+" and "/", and no "=" padding. */
function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}