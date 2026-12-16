// Reactions on comments: how Greenwright answers a command without adding
// another comment (Section 4.2): 👍 carried out, 👎 refused, 😕 not understood.
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The reactions Greenwright uses, in GitHub's names. */
export type Reaction = "+1" | "-1" | "confused";

/**
 * Adds `reaction` to the comment. The token needs issues: write. Reacting
 * twice is harmless: GitHub answers 200 for a reaction that already exists.
 * Never throws.
 */
export async function reactToComment(
  token: string,
  repo: RepoRef,
  commentId: number,
  reaction: Reaction,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<undefined>> {
  if (!Number.isSafeInteger(commentId) || commentId <= 0) {
    return { ok: false, error: `${commentId} is not a comment id` };
  }
  const response = await callGitHub(fetchImpl, {
    method: "POST",
    path: `/repos/${repo.owner}/${repo.name}/issues/comments/${commentId}/reactions`,
    token,
    body: { content: reaction },
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 201 && response.value.status !== 200) {
    return { ok: false, error: `GitHub refused the reaction on comment ${commentId} (HTTP ${response.value.status})` };
  }
  return { ok: true, value: undefined };
}
