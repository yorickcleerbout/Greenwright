// Run tokens (Section 3.1): what a sandbox shows the model proxy instead of an
// API key. Each token belongs to one run of one agent, carries what that run
// may use, and stops working when the run ends or the token expires. The real
// API keys never leave the proxy.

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

/**
 * Creates an empty set of run tokens. `now` is the clock; tests pass a fake one.
 *
 * Stub: issues tokens that never work.
 */
export function createRunTokens(_now: () => number = Date.now): RunTokens {
  return { issue: () => "", check: () => undefined, revoke: () => {} };
}