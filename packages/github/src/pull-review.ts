// The combined review (Section 7.2): one review of type "comment" on the
// pull request, with every reviewer's findings, those on lines of the diff
// as inline comments. The App never approves or requests changes as a
// review: the check runs carry the verdicts, and it authored the pull
// request, which GitHub would not let it approve anyway.
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** One inline comment, on a line of the head's version of a file, which must be in the diff. */
export interface ReviewComment {
  readonly path: string;
  readonly line: number;
  readonly body: string;
}

/** The review to post. */
export interface PullReviewText {
  readonly pull: number;
  readonly commitId: string;
  readonly body: string;
  readonly comments: readonly ReviewComment[];
}

export async function postPullReview(token: string, repo: RepoRef, review: PullReviewText, fetchImpl: typeof fetch = fetch): Promise<Result<{ readonly id: number }>> {
  return { ok: false, error: "not implemented" };
}
