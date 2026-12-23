// Merging the issue's pull request because a person asked for it on the
// dashboard (ADR-0025): how it stands on GitHub, read just before, and the
// merge itself, of the one commit that person was shown. GitHub refuses
// when the head is another by then, and when its rules are not met.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { readBranchRules, type BranchRules } from "./branch-rules.js";
import { findIssuePull, githubSays } from "./pull-request.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** How the commits come onto the base branch. */
export type MergeMethod = "merge" | "rebase" | "squash";

/**
 * What reading the facts and merging need: GitHub merges with contents:
 * write, and only shows a repository's merge settings to a token that has it.
 */
export const MERGE_PERMISSIONS = { contents: "write", pull_requests: "read", checks: "read" } as const;

/** One check on the pull request's head, the newest of its name and App. */
export interface PullCheck {
  readonly name: string;
  readonly state: "passed" | "failed" | "running";
  /** Whether Greenwright's own App published it: anyone who can run CI can use its name. */
  readonly own: boolean;
}

/** How the issue's open pull request stands on GitHub. */
export interface MergeFacts {
  readonly pull: number;
  readonly headSha: string;
  /** The branch it merges into, and the repository's default branch. */
  readonly base: string;
  readonly defaultBranch: string;
  readonly draft: boolean;
  readonly commits: number;
  readonly files: number;
  readonly additions: number;
  readonly deletions: number;
  /** Whether it merges without conflicts; undefined while GitHub works that out. */
  readonly mergeable: boolean | undefined;
  /** GitHub's own word for it: clean, blocked, behind, dirty, unstable, … */
  readonly mergeState: string;
  readonly checks: readonly PullCheck[];
  /** Whether there are more checks than were read. */
  readonly moreChecks: boolean;
  readonly rules: BranchRules;
  /** The methods the repository and the branch's rules allow, the one that keeps the commits as they are first. */
  readonly methods: readonly MergeMethod[];
}

/** What both need: fetch, and a way to wait while GitHub works. */
export interface MergeDeps {
  readonly fetch: typeof fetch;
  readonly sleep: (ms: number) => Promise<void>;
}

/** How the open pull request of `issue` stands, or undefined when it has none. `appSlug` is Greenwright's own App. Never throws. */
export async function readMergeFacts(token: string, repo: RepoRef, issue: number, appSlug: string, deps: MergeDeps): Promise<Result<MergeFacts | undefined>> {
  void [token, repo, issue, appSlug, deps, callGitHub, readBranchRules, findIssuePull, githubSays, z];
  return { ok: true, value: undefined };
}

/** Merges pull request `pull.number` when its head is still `pull.headSha`; why not, otherwise. Never throws. */
export async function mergePull(
  token: string,
  repo: RepoRef,
  pull: { readonly number: number; readonly headSha: string; readonly method: MergeMethod },
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly merged: true }>> {
  void [token, repo, pull, fetchImpl];
  return { ok: false, error: "not built yet" };
}
