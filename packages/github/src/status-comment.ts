// The sticky status comment (Section 4.3): one comment per issue that says
// where Greenwright is, edited in place as the run moves on. It is the
// issue's marked comment for the "status" step (marked-comment.ts), so that
// after a crash or a retry Greenwright finds and updates it instead of adding
// another one.
import { findMarkedComment, upsertMarkedComment, type CommentTarget } from "./marked-comment.js";
import { HTML_COMMENT, renderMarker } from "./marker.js";
import type { Result } from "./result.js";

/** What the status comment says. Written by Greenwright, never copied from an issue. */
export interface Status {
  /** Where the run is, in a few words: "Picked up", "Waiting for spec approval". */
  readonly headline: string;
  /** What happens next, or what a person should do. */
  readonly detail: string;
}

/** Where the issue's comments are, and who Greenwright is on GitHub. */
export type StatusTarget = CommentTarget;

/** The marker step that identifies the status comment. */
const STATUS_STEP = "status";

/**
 * A record: what Greenwright needs to carry on with the issue if its store
 * is lost (ADR-0007), encoded by the caller as base64url so it can never end
 * the HTML comment it sits in. 8 KB is far more than a record needs.
 */
const RECORD_TEXT = /^[A-Za-z0-9_-]{1,8192}$/;
/** The record's line in the comment, exactly as upsertStatusComment writes it. */
const RECORD_LINE = /<!-- greenwright:record ([A-Za-z0-9_-]{1,8192}) -->/g;

/** The longest headline; it is a title, not a paragraph. */
const MAX_HEADLINE_LENGTH = 80;

/** The status's text, without the marker; or why it cannot be written. */
function statusText(status: Status): Result<string> {
  const { headline, detail } = status;
  if (headline.length === 0 || headline.length > MAX_HEADLINE_LENGTH || /[\r\n]/.test(headline)) {
    return { ok: false, error: "a status headline is one line of at most 80 characters" };
  }
  if (HTML_COMMENT.test(headline) || HTML_COMMENT.test(detail)) {
    return { ok: false, error: "a status may not contain HTML comments" };
  }
  return { ok: true, value: `### Greenwright: ${headline}\n\n${detail}` };
}

/**
 * The text of the status comment, ending with its marker. The text must not
 * contain HTML comment syntax: a second marker in it would make the comment
 * unrecognisable (findMarker refuses two), and Greenwright would then post
 * a new status comment on every retry.
 */
export function renderStatusComment(status: Status, run: string, issue: number): Result<string> {
  const text = statusText(status);
  if (!text.ok) {
    return text;
  }
  const marker = renderMarker({ run, issue, step: STATUS_STEP });
  return marker.ok ? { ok: true, value: `${text.value}\n\n${marker.value}` } : marker;
}

/** The id of the issue's status comment, or undefined if there is none yet. Never throws. */
export async function findStatusComment(target: StatusTarget, fetchImpl: typeof fetch = fetch): Promise<Result<number | undefined>> {
  const found = await findMarkedComment(target, STATUS_STEP, fetchImpl);
  return found.ok ? { ok: true, value: found.value?.id } : found;
}

/**
 * Writes the issue's status comment: updates the existing one, or creates
 * it. `record`, when given, is kept in it out of sight, for findStatusRecord.
 * The token needs issues: write. Never throws.
 */
export async function upsertStatusComment(
  target: StatusTarget,
  run: string,
  status: Status,
  fetchImpl: typeof fetch = fetch,
  record?: string,
): Promise<Result<{ readonly id: number; readonly created: boolean }>> {
  if (record !== undefined && !RECORD_TEXT.test(record)) {
    return { ok: false, error: "a status record is 1 to 8,192 characters of base64url" };
  }
  const text = statusText(status);
  if (!text.ok) return text;
  const hidden = record === undefined ? undefined : `<!-- greenwright:record ${record} -->`;
  return upsertMarkedComment(target, run, STATUS_STEP, text.value, fetchImpl, hidden);
}
/**
 * The record Greenwright keeps in the issue's status comment (see
 * upsertStatusComment), or undefined when there is no status comment or it
 * holds no record, or two. Only the App's own status comment is read
 * (findMarkedComment), so nobody else's comment can pass for it. Never throws.
 */
export async function findStatusRecord(target: StatusTarget, fetchImpl: typeof fetch = fetch): Promise<Result<string | undefined>> {
  const found = await findMarkedComment(target, STATUS_STEP, fetchImpl);
  if (!found.ok) return found;
  const records = [...(found.value?.body ?? "").matchAll(RECORD_LINE)];
  return { ok: true, value: records.length === 1 ? records[0]?.[1] : undefined };
}
