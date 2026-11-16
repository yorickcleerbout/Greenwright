// Who may start a run (Section 8.5): the trigger label counts only if the
// person who added it has triage permission or more on the repository.
// Anyone else's label, however it got there, is ignored.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { isGitHubLogin } from "./registration.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/**
 * The person who most recently added `label` to the issue.
 *
 * Stub: finds nobody.
 */
export async function findLabelActor(
  _token: string,
  _repo: RepoRef,
  _issue: number,
  _label: string,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<string>> {
  return { ok: false, error: "not implemented yet" };
}