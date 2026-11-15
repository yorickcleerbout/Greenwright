// Installation tokens are valid for an hour. Asking GitHub for a new one on
// every request would be slow and wasteful, so tokens are kept in memory and
// reused, but only for exactly the same repository and permissions, and never
// close to their expiry.
import type { InstallationToken, TokenPermissions } from "./installation.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** Asks GitHub for a new token (in practice: JWT, installation lookup, token request). */
export type MintToken = (repo: RepoRef, permissions: TokenPermissions) => Promise<Result<InstallationToken>>;

/** Hands out installation tokens, reusing them while they are fresh. */
export interface TokenStore {
  /** A token for `repo` with exactly `permissions`. */
  get(repo: RepoRef, permissions: TokenPermissions): Promise<Result<InstallationToken>>;
  /** Forgets every token, for example when Greenwright stops or the key changes. */
  clear(): void;
}

/**
 * A store that mints tokens with `mint`. `now` is the clock; tests pass a fake one.
 *
 * Stub: hands out nothing.
 */
export function createTokenStore(_mint: MintToken, _now: () => number = Date.now): TokenStore {
  return {
    get: async () => ({ ok: false, error: "not implemented yet" }),
    clear: () => {},
  };
}