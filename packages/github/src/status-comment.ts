// The sticky status comment (Section 4.3): one comment per issue that says
// where Greenwright is, edited in place as the run moves on. It carries a
// marker (ADR-0007), so that after a crash or a retry Greenwright finds and
// updates its comment instead of adding another one.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { findOwnMarker, renderMarker } from "./marker.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** What the status comment says. Written by Greenwright, never copied from an issue. */
export interface Status {
  /** Where the run is, in a few words: "Picked up", "Waiting for spec approval". */
  readonly headline: string;
  /** What happens next, or what a person should do. */
  readonly detail: string;
}

/** The marker step that identifies the status comment. */
const STATUS_STEP = "status";


/** The longest headline; it is a title, not a paragraph. */
const MAX_HEADLINE_LENGTH = 80;

/**
 * The text of the status comment, ending with its marker. The text must not
 * contain HTML comment syntax: a second marker in it would make the comment
 * unrecognisable (findMarker refuses two), and Greenwright would then post
 * a new status comment on every retry.
 */
export function renderStatusComment(status: Status, run: string, issue: number): Result<string> {
  const { headline, detail } = status;
  if (headline.length === 0 || headline.length > MAX_HEADLINE_LENGTH || /[\r\n]/.test(headline)) {
    return { ok: false, error: "a status headline is one line of at most 80 characters" };
  }
  if (/<!--|-->/.test(headline) || /<!--|-->/.test(detail)) {
    return { ok: false, error: "a status may not contain HTML comments" };
  }
  const marker = renderMarker({ run, issue, step: STATUS_STEP });
  if (!marker.ok) {
    return marker;
  }
  return { ok: true, value: `### Greenwright: ${headline}\n\n${detail}\n\n${marker.value}` };
}


/** Where the issue's comments are, and who Greenwright is on GitHub. */
export interface StatusTarget {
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
});

/** One page of comments; a full page means there may be more. */
const COMMENTS_PER_PAGE = 100;

/**
 * The id of the issue's status comment, or undefined if there is none yet.
 * Only the App's own comments count (findOwnMarker), and only a marker for
 * this issue and the status step. Never throws.
 */
export async function findStatusComment(
  target: StatusTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<number | undefined>> {
  const { repo, issue } = target;
  const where = `${repo.owner}/${repo.name}#${issue}`;
  const response = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/comments`,
    token: target.token,
    query: { per_page: String(COMMENTS_PER_PAGE) },
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the comment list for ${where} with HTTP ${response.value.status}` };
  }
  const parsed = z.array(IssueComment).safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer for ${where} was not a list of comments` };
  }

  const ours = parsed.data.find((comment) => {
    const marker = findOwnMarker({ body: comment.body ?? "", author: comment.user?.login ?? "" }, target.appSlug);
    return marker !== undefined && marker.issue === issue && marker.step === STATUS_STEP;
  });
  if (ours !== undefined) {
    return { ok: true, value: ours.id };
  }
  // Not on a full page: it may be on the next one. Refuse rather than post a
  // second status comment.
  if (parsed.data.length >= COMMENTS_PER_PAGE) {
    return { ok: false, error: `${where} has too many comments to be sure there is no status comment yet` };
  }
  return { ok: true, value: undefined };
}


const CreatedComment = z.object({ id: z.number().int().positive() });

/**
 * Writes the issue's status comment: updates the existing one, or creates it.
 * The token needs issues: write. Never throws.
 *
 * Two writers at the same moment could both find no comment and both create
 * one; the lease on the issue (Step 12) is what makes sure there is only one
 * writer.
 */
export async function upsertStatusComment(
  target: StatusTarget,
  run: string,
  status: Status,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly id: number; readonly created: boolean }>> {
  const { repo, issue, token } = target;
  const body = renderStatusComment(status, run, issue);
  if (!body.ok) {
    return body;
  }
  const existing = await findStatusComment(target, fetchImpl);
  if (!existing.ok) {
    return existing;
  }

  const response =
    existing.value === undefined
      ? await callGitHub(fetchImpl, {
          method: "POST",
          path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/comments`,
          token,
          body: { body: body.value },
        })
      : await callGitHub(fetchImpl, {
          method: "PATCH",
          path: `/repos/${repo.owner}/${repo.name}/issues/comments/${existing.value}`,
          token,
          body: { body: body.value },
        });
  if (!response.ok) {
    return response;
  }

  const expected = existing.value === undefined ? 201 : 200;
  if (response.value.status !== expected) {
    return { ok: false, error: `GitHub refused to write the status comment on ${repo.owner}/${repo.name}#${issue} (HTTP ${response.value.status})` };
  }
  const written = CreatedComment.safeParse(response.value.body);
  if (!written.success) {
    return { ok: false, error: "GitHub's answer did not describe a comment" };
  }
  return { ok: true, value: { id: written.data.id, created: existing.value === undefined } };
}