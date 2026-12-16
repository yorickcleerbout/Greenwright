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
  // Requests to GitHub that are still on their way, so that two callers asking
  // for the same token at the same moment share one request instead of two.
  const pending = new Map<string, Promise<Result<InstallationToken>>>();
  // Counts calls to clear(). A request that started before the latest clear()
  // may still finish afterwards; its token must not slip back into the store.
  let generation = 0;

  return {
    get(repo, permissions) {
      const key = cacheKey(repo, permissions);
      const cached = tokens.get(key);
      if (cached !== undefined && cached.expiresAtMs - now() > REFRESH_MARGIN_MS) {
        return Promise.resolve({ ok: true, value: cached });
      }
      tokens.delete(key);

      const running = pending.get(key);
      if (running !== undefined) {
        return running;
      }

      const startedIn = generation;
      const minting = mint(repo, permissions).then(
        (result) => {
          pending.delete(key);
          // Only successes are kept: after a failure, the next call tries again.
          if (result.ok && startedIn === generation) {
            tokens.set(key, result.value);
          }
          return result;
        },
        (error: unknown): Result<InstallationToken> => {
          // `mint` should return errors, not throw them; if it throws anyway,
          // the store must not stay stuck on a broken request.
          pending.delete(key);
          return { ok: false, error: `could not get a token: ${error instanceof Error ? error.message : String(error)}` };
        },
      );
      pending.set(key, minting);
      return minting;
    },
    clear() {
      generation += 1;
      tokens.clear();
      pending.clear();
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
