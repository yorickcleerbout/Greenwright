// The App's credentials, turned into the `mint` that a TokenStore needs:
// a fresh JWT, the installation for the repository, and a narrow token.
import { createAppJwt } from "./app-jwt.js";
import { createInstallationToken, getRepoInstallation } from "./installation.js";
import type { MintToken } from "./token-store.js";

/** What identifies the App: its ID and its private key (PEM text). */
export interface AppCredentials {
  readonly appId: number;
  readonly privateKey: string;
}

/**
 * A MintToken that asks GitHub for tokens as this App.
 *
 * Stub: refuses every request.
 */
export function createAppMinter(
  _credentials: AppCredentials,
  _fetchImpl: typeof fetch = fetch,
  _now: () => number = Date.now,
): MintToken {
  return async () => ({ ok: false, error: "not implemented yet" });
}