// What the reviews look like on GitHub (Section 7): a check run per
// reviewer, a check run with the build's cycle report, and one combined
// review with the findings, those on lines of the diff inline. Everything a
// model wrote is published as plain text (plainMarkdown): no mentions,
// references, links or markup. Pure: no I/O, never throws.
import type { PlannedTest, Review, ReviewLens } from "@greenwright/agents";
import type { CheckRunText, PullReviewText } from "@greenwright/github";

/** A lens and the review it gave. */
export interface LensReview {
  readonly lens: ReviewLens;
  readonly review: Review;
}

export function linesInPatch(patch: string): ReadonlySet<number> {
  return new Set();
}

export function reviewCheckRun(lensReview: LensReview, headSha: string): CheckRunText {
  return { name: "", headSha, conclusion: "neutral", title: "", summary: "", annotations: [] };
}
