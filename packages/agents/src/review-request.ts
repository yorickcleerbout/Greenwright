// A reviewer's request (Section 5.5): what it asks the model to review. The
// reviewer reads the pull request's code through the agent loop's read-only
// tools (ADR-0017), in a checkout of the branch's head. The approved spec and
// plan, the diff and the verifier's notes reach the model as data: the spec
// was written from someone else's issue, and the diff and notes come from a
// model and the repository's tests. It never sees the builder's reasoning.
// The instructions are fixed text, one set per lens.
import type { MessagesRequest } from "./intake-request.js";

/** A reviewer: a name for its check run, and what it looks at. */
export interface ReviewLens {
  readonly name: string;
  readonly focus: readonly string[];
}

/** One file the pull request changes, as GitHub's comparison has it. */
export interface ReviewedFile {
  readonly path: string;
  readonly status: "added" | "modified" | "removed";
  /** The unified diff of the file, when GitHub gives one (not for large or binary files). */
  readonly patch?: string;
}

/** What a reviewer works from. */
export interface ReviewInput {
  readonly spec: string;
  readonly plan: string;
  readonly lens: ReviewLens;
  readonly files: readonly ReviewedFile[];
  /** The verifier's notes on the build, one per line. */
  readonly notes: readonly string[];
}

export const REVIEW_MAX_TOKENS = 0;
export const REVIEW_MAX_DIFF = 0;
export const REVIEW_SYSTEM = "";

export function reviewRequest(input: ReviewInput, model: string): MessagesRequest {
  return { model: "", max_tokens: 0, system: "", messages: [{ role: "user", content: "{}" }] };
}
