// Reactions on comments: how Greenwright answers a command without adding
// another comment (Section 4.2): 👍 carried out, 👎 refused, 😕 not understood.
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The reactions Greenwright uses, in GitHub's names. */
export type Reaction = "+1" | "-1" | "confused";

/**
 * Adds `reaction` to the comment. The token needs issues: write.
 *
 * Stub: reacts to nothing.
 */
export async function reactToComment(
  _token: string,
  _repo: RepoRef,
  _commentId: number,
  _reaction: Reaction,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<undefined>> {
  return { ok: false, error: "not implemented yet" };
}