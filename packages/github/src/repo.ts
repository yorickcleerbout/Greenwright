// A repository, as "owner/name", checked before it goes anywhere near a URL.
import { isGitHubLogin } from "./registration.js";
import type { Result } from "./result.js";

/** A repository on GitHub. */
export interface RepoRef {
  readonly owner: string;
  readonly name: string;
}

/**
 * Reads "owner/name".
 *
 * Stub: refuses everything.
 */
export function parseRepo(_text: string): Result<RepoRef> {
  return { ok: false, error: "not implemented yet" };
}