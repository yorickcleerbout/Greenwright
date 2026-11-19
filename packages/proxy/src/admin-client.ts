// Greenwright's side of the model proxy's admin server: hand out run tokens,
// read a run's usage, end a run. Only the host talks to the admin server.
import type { Usage } from "./budget.js";
import type { Grant } from "./run-tokens.js";

/** A value, or why there is none. */
export type AdminResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The admin server's operations. */
export interface AdminClient {
  issue(grant: Grant): Promise<AdminResult<string>>;
  usage(runId: string): Promise<AdminResult<Usage>>;
  revoke(runId: string): Promise<AdminResult<undefined>>;
}

/**
 * A client for the admin server at `baseUrl` (http://127.0.0.1:<port>).
 *
 * Stub: every call fails.
 */
export function createAdminClient(_baseUrl: string, _secret: string, _fetchImpl: typeof fetch = fetch): AdminClient {
  const fail = async () => ({ ok: false as const, error: "not implemented yet" });
  return { issue: fail, usage: fail, revoke: fail };
}