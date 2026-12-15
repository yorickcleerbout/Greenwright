// What the rules on a branch demand before a pull request can be merged
// into it: the status checks it requires (and from which App), and how many
// approving reviews. `greenwright check --repo` reads them to tell a
// maintainer whether Greenwright's checks actually stop a merge (ADR-0004).
// The endpoint needs only metadata: read, which every token has.
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** One required status check: its name, and the App it must come from, if any. */
export interface RequiredCheck {
  readonly context: string;
  /** The App ID the check must come from; absent when any source will do. */
  readonly integrationId?: number;
}

/** The merge requirements of a branch, from every ruleset that applies to it. */
export interface BranchRules {
  readonly requiredChecks: readonly RequiredCheck[];
  /** The most approving reviews any ruleset requires; 0 when none does. */
  readonly requiredApprovals: number;
}

/**
 * The rules on `branch` of `repo`, from GitHub's rules for a branch.
 * Never throws.
 *
 * Stub: none.
 */
export async function readBranchRules(token: string, repo: RepoRef, branch: string, fetchImpl: typeof fetch = fetch): Promise<Result<BranchRules>> {
  void token;
  void repo;
  void branch;
  void fetchImpl;
  return { ok: true, value: { requiredChecks: [], requiredApprovals: 0 } };
}
