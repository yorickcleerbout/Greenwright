// The issue's pull request (Section 7): one per issue, from its own branch,
// greenwright/issue-<n>, to the default branch. Its body ends with a marker
// (ADR-0007), and an open pull request from the branch is updated rather
// than a second one opened. Before a build starts over, the branch an
// earlier build left is deleted: only that branch, which Greenwright alone
// writes.
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** What the pull request says, and who wrote it. */
export interface PullRequestText {
  readonly issue: number;
  /** The run, for the marker. */
  readonly run: string;
  /** The branch it merges into: the default branch. */
  readonly base: string;
  readonly title: string;
  /** Markdown, without HTML comments: the marker is added after it. */
  readonly body: string;
}

/** The pull request, and whether this call opened it or updated one already open. */
export interface IssuePull {
  readonly number: number;
  readonly url: string;
  readonly created: boolean;
}

export async function openPullRequest(token: string, repo: RepoRef, text: PullRequestText, fetchImpl: typeof fetch = fetch): Promise<Result<IssuePull>> {
  return { ok: false, error: "not implemented" };
}

export async function deleteIssueBranch(token: string, repo: RepoRef, issue: number, fetchImpl: typeof fetch = fetch): Promise<Result<{ readonly deleted: boolean }>> {
  return { ok: false, error: "not implemented" };
}
