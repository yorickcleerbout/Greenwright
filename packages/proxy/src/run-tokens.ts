// Run tokens (Section 3.1): what a sandbox shows the model proxy instead of an
// API key. Each token belongs to one run of one agent, carries what that run
// may use, and stops working when the run ends or the token expires. The real
// API keys never leave the proxy.
import { createHash, randomBytes } from "node:crypto";

/** What one run may do through the model proxy. */
export interface Grant {
  readonly runId: string;
  readonly agent: string;
  /** The models this run may call, by exact name. */
  readonly models: readonly string[];
  readonly budget: { readonly maxTokens: number; readonly maxCostUsd: number };
  /** When the token stops working, in milliseconds since 1970. */
  readonly expiresAtMs: number;
}

/** Hands out run tokens and looks them up. */
export interface RunTokens {
  /** A new token for `grant`. */
  issue(grant: Grant): string;
  /** The grant behind `token`, or undefined for an unknown, revoked or expired one. */
  check(token: string): Grant | undefined;
  /** Ends every token of a run. */
  revoke(runId: string): void;
}

/** "gwr_" and 32 random bytes in base64url: easy to recognise in a leak, impossible to guess. */
const TOKEN = /^gwr_[A-Za-z0-9_-]{43}$/;

/** The SHA-256 of a token, in hexadecimal: what the proxy keeps instead of the token itself. */
function fingerprint(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/**
 * Creates an empty set of run tokens. `now` is the clock; tests pass a fake one.
 * Tokens are kept only as fingerprints, looked up by fingerprint: no token is
 * ever compared character by character, so timing reveals nothing about it.
 */
export function createRunTokens(now: () => number = Date.now): RunTokens {
  const grants = new Map<string, Grant>();

  return {
    issue(grant) {
      const token = `gwr_${randomBytes(32).toString("base64url")}`;
      grants.set(fingerprint(token), grant);
      return token;
    },
    check(token) {
      if (!TOKEN.test(token)) {
        return undefined;
      }
      const key = fingerprint(token);
      const grant = grants.get(key);
      if (grant === undefined) {
        return undefined;
      }
      if (grant.expiresAtMs <= now()) {
        grants.delete(key);
        return undefined;
      }
      return grant;
    },
    revoke(runId) {
      for (const [key, grant] of grants) {
        if (grant.runId === runId) {
          grants.delete(key);
        }
      }
    },
  };
}
