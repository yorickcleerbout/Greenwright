// Comments Greenwright keeps on an issue, one per step (ADR-0007): the status
// comment, and the spec comment that holds SPEC.md and PLAN.md for approval.
// Each ends with a marker naming its issue and step. Greenwright finds its
// comment again by that marker and by its author, since anyone can paste a
// marker, and edits it in place instead of adding another one.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { readPages } from "./pages.js";
import { findOwnMarker, HTML_COMMENT, renderMarker } from "./marker.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** Where the issue's comments are, and who Greenwright is on GitHub. */
export interface CommentTarget {
  readonly token: string;
  readonly repo: RepoRef;
  readonly issue: number;
  /** The App's slug (from GET /app): its comments are written by "<slug>[bot]". */
  readonly appSlug: string;
}

const IssueComment = z.object({
  id: z.number().int().positive(),
  body: z.string().nullable(),
  // null when the author's account was deleted.
  user: z.object({ login: z.string() }).nullable(),
  // When the text last changed, as GitHub says: what an approval is bound to (ADR-0023).
  updated_at: z.string().optional(),
});

/**
 * The issue's comment for `step`, with its text, or undefined if there is
 * none yet. Only the App's own comments count (findOwnMarker), and only a
 * marker for this issue and step. Never throws.
 */
export async function findMarkedComment(
  target: CommentTarget,
  step: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly id: number; readonly body: string; readonly updatedAt?: string } | undefined>> {
  const { repo, issue } = target;
  const where = `${repo.owner}/${repo.name}#${issue}`;
  // Every page: on a long discussion, Greenwright's comment may be past the
  // first 100, and missing it would post a second one.
  const response = await readPages(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/comments`,
    token: target.token,
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the comment list for ${where} with HTTP ${response.value.status}` };
  }
  const parsed = z.array(IssueComment).safeParse(response.value.items);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer for ${where} was not a list of comments` };
  }

  const ours = parsed.data.find((comment) => {
    const marker = findOwnMarker({ body: comment.body ?? "", author: comment.user?.login ?? "" }, target.appSlug);
    return marker !== undefined && marker.issue === issue && marker.step === step;
  });
  return {
    ok: true,
    value: ours === undefined ? undefined : { id: ours.id, body: ours.body ?? "", ...(ours.updated_at === undefined ? {} : { updatedAt: ours.updated_at }) },
  };
}

const CreatedComment = z.object({ id: z.number().int().positive() });

/**
 * Writes the issue's comment for `step`: `text`, then the marker. Updates the
 * existing one, or creates it. The text must not contain HTML comment
 * syntax: a second marker in it would make the comment unrecognisable
 * (findMarker refuses two), and Greenwright would then post a new one every
 * time. The token needs issues: write. Never throws.
 *
 * `hidden`, when given, is an HTML comment of the caller's own that goes
 * right before the marker; the text itself may still hold none.
 *
 * Two writers at the same moment could both find no comment and both create
 * one; the lease on the issue (Step 12) is what makes sure there is only one
 * writer.
 */
export async function upsertMarkedComment(
  target: CommentTarget,
  run: string,
  step: string,
  text: string,
  fetchImpl: typeof fetch = fetch,
  hidden?: string,
): Promise<Result<{ readonly id: number; readonly created: boolean }>> {
  const { repo, issue, token } = target;
  if (HTML_COMMENT.test(text)) {
    return { ok: false, error: "a comment Greenwright writes may not contain HTML comments" };
  }
  const marker = renderMarker({ run, issue, step });
  if (!marker.ok) {
    return marker;
  }
  const existing = await findMarkedComment(target, step, fetchImpl);
  if (!existing.ok) {
    return existing;
  }

  // `hidden` is a line the caller built and checked itself (the status
  // comment's record); it goes right before the marker, out of sight.
  const body = hidden === undefined ? `${text}\n\n${marker.value}` : `${text}\n\n${hidden}\n${marker.value}`;
  const response =
    existing.value === undefined
      ? await callGitHub(fetchImpl, { method: "POST", path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/comments`, token, body: { body } })
      : await callGitHub(fetchImpl, { method: "PATCH", path: `/repos/${repo.owner}/${repo.name}/issues/comments/${existing.value.id}`, token, body: { body } });
  if (!response.ok) {
    return response;
  }

  const expected = existing.value === undefined ? 201 : 200;
  if (response.value.status !== expected) {
    return { ok: false, error: `GitHub refused to write the ${step} comment on ${repo.owner}/${repo.name}#${issue} (HTTP ${response.value.status})` };
  }
  const written = CreatedComment.safeParse(response.value.body);
  if (!written.success) {
    return { ok: false, error: "GitHub's answer did not describe a comment" };
  }
  return { ok: true, value: { id: written.data.id, created: existing.value === undefined } };
}
