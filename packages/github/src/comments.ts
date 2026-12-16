// New comments on an issue: the ones written after Greenwright last looked.
// Commands are only ever taken from new comments (Section 4.2), so an old
// comment that someone edits later can never turn into a command.
import { z } from "zod";
import { readPages } from "./pages.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** Where reading comments continues: after this comment id, created at or after this time. */
export interface CommentCursor {
  /** The id of the last comment already handled; 0 if none. */
  readonly afterId: number;
  /** An ISO 8601 time: comments created before it are not new. */
  readonly since: string;
}

/** A comment as Greenwright uses it. Its body is untrusted text. */
export interface NewComment {
  readonly id: number;
  readonly author: string;
  readonly body: string;
  readonly createdAt: string;
}

const ListedComment = z.object({
  id: z.number().int().positive(),
  body: z.string().nullable(),
  // null when the author's account was deleted.
  user: z.object({ login: z.string() }).nullable(),
  created_at: z.iso.datetime(),
});

/**
 * The comments on the issue that are new since `cursor`, oldest first.
 * GitHub's `since` only narrows the list to comments *updated* since then,
 * which includes old comments edited later; those are filtered out by their
 * creation time and id. Never throws.
 */
export async function listNewComments(
  token: string,
  repo: RepoRef,
  issue: number,
  cursor: CommentCursor,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<readonly NewComment[]>> {
  const where = `${repo.owner}/${repo.name}#${issue}`;
  // Every page: a full first page may leave a command on the next one.
  const response = await readPages(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/comments`,
    token,
    query: { since: cursor.since },
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the comment list for ${where} with HTTP ${response.value.status}` };
  }
  const parsed = z.array(ListedComment).safeParse(response.value.items);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer for ${where} was not a list of comments` };
  }

  const since = Date.parse(cursor.since);
  const fresh = parsed.data
    .filter((comment) => comment.id > cursor.afterId && Date.parse(comment.created_at) >= since)
    .sort((a, b) => a.id - b.id)
    .map((comment) => ({
      id: comment.id,
      author: comment.user?.login ?? "ghost",
      body: comment.body ?? "",
      createdAt: comment.created_at,
    }));
  return { ok: true, value: fresh };
}
