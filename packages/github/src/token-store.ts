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
 * A token is replaced once it has 5 minutes or less left: enough margin for a
 * slow request that starts with the token to finish before GitHub refuses it.
 */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** A store that mints tokens with `mint`. `now` is the clock; tests pass a fake one. */
export function createTokenStore(mint: MintToken, now: () => number = Date.now): TokenStore {
  const tokens = new Map<string, InstallationToken>();

  return {
    async get(repo, permissions) {
      const key = cacheKey(repo, permissions);
      const cached = tokens.get(key);
      if (cached !== undefined && cached.expiresAtMs - now() > REFRESH_MARGIN_MS) {
        return { ok: true, value: cached };
      }

      const result = await mint(repo, permissions);
      if (result.ok) {
        tokens.set(key, result.value);
      }
      return result;
    },
    clear() {
      tokens.clear();
    },
  };
}


/**
 * The cache key: the repository in lower case (GitHub ignores case in names),
 * and the permissions sorted by name, so {issues, metadata} and {metadata,
 * issues} are the same request. Different permissions never share a token.
 */
function cacheKey(repo: RepoRef, permissions: TokenPermissions): string {
  const sorted = Object.entries(permissions)
    .map(([name, level]) => `${name}:${level}`)
    .sort()
    .join(",");
  return `${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}|${sorted}`;
}