// New comments on an issue: the ones written after Greenwright last looked.
// Commands are only ever taken from new comments (Section 4.2), so an old
// comment that someone edits later can never turn into a command.
import { z } from "zod";
import { callGitHub } from "./api.js";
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

/**
 * The comments on the issue that are new since `cursor`, oldest first.
 *
 * Stub: finds none.
 */
export async function listNewComments(
  _token: string,
  _repo: RepoRef,
  _issue: number,
  _cursor: CommentCursor,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<readonly NewComment[]>> {
  return { ok: false, error: "not implemented yet" };
}