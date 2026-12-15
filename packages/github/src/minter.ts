// The App's credentials, turned into the `mint` that a TokenStore needs:
// a fresh JWT, the installation for the repository, and a narrow token.
import { createAppJwt } from "./app-jwt.js";
import { createInstallationToken, getRepoInstallation } from "./installation.js";
import type { MintToken } from "./token-store.js";

/** What identifies the App: its ID and its private key (PEM text). */
export interface AppCredentials {
  /** The client ID ("Iv…"), or the App ID (appIssuer). */
  readonly appId: number | string;
  readonly privateKey: string;
}

/**
 * A MintToken that asks GitHub for tokens as this App. Each call signs a new
 * JWT: it lives for the few requests of one mint and is never kept.
 */
export function createAppMinter(
  credentials: AppCredentials,
  fetchImpl: typeof fetch = fetch,
  now: () => number = Date.now,
): MintToken {
  return async (repo, permissions) => {
    const jwt = createAppJwt(credentials.appId, credentials.privateKey, now());
    if (!jwt.ok) {
      return jwt;
    }
    const installation = await getRepoInstallation(jwt.value, repo, fetchImpl);
    if (!installation.ok) {
      return installation;
    }
    return createInstallationToken(jwt.value, installation.value, repo, permissions, fetchImpl);
  };
}