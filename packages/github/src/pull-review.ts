// The combined review (Section 7.2): one review of type "comment" on the
// pull request, with every reviewer's findings, those on lines of the diff
// as inline comments. The App never approves or requests changes as a
// review: the check runs carry the verdicts, and it authored the pull
// request, which GitHub would not let it approve anyway.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { HTML_COMMENT } from "./marker.js";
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

const Posted = z.object({ id: z.number().int().positive() });

/**
 * Posts `review` on pull request `review.pull`, at the commit it reviewed.
 * The token needs pull_requests: write. Never throws.
 */
export async function postPullReview(
  token: string,
  repo: RepoRef,
  review: PullReviewText,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly id: number }>> {
  if ([review.body, ...review.comments.map((comment) => comment.body)].some((text) => HTML_COMMENT.test(text))) {
    return { ok: false, error: "a review Greenwright writes may not contain HTML comments" };
  }
  const posted = await callGitHub(fetchImpl, {
    method: "POST",
    path: `/repos/${repo.owner}/${repo.name}/pulls/${review.pull}/reviews`,
    token,
    body: {
      commit_id: review.commitId,
      event: "COMMENT",
      body: review.body,
      comments: review.comments.map((comment) => ({ path: comment.path, line: comment.line, side: "RIGHT", body: comment.body })),
    },
  });
  if (!posted.ok) {
    return posted;
  }
  const answer = posted.value.status === 200 ? Posted.safeParse(posted.value.body) : undefined;
  if (answer === undefined || !answer.success) {
    return { ok: false, error: `GitHub refused the review of pull request #${review.pull} (HTTP ${posted.value.status})` };
  }
  return { ok: true, value: { id: answer.data.id } };
}
