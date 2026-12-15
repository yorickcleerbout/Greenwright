// The sticky status comment (Section 4.3): one comment per issue that says
// where Greenwright is, edited in place as the run moves on. It is the
// issue's marked comment for the "status" step (marked-comment.ts), so that
// after a crash or a retry Greenwright finds and updates it instead of adding
// another one.
import { findMarkedComment, upsertMarkedComment, type CommentTarget } from "./marked-comment.js";
import { renderMarker } from "./marker.js";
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

/** The longest headline; it is a title, not a paragraph. */
const MAX_HEADLINE_LENGTH = 80;

/** The status's text, without the marker; or why it cannot be written. */
function statusText(status: Status): Result<string> {
  const { headline, detail } = status;
  if (headline.length === 0 || headline.length > MAX_HEADLINE_LENGTH || /[\r\n]/.test(headline)) {
    return { ok: false, error: "a status headline is one line of at most 80 characters" };
  }
  if (/<!--|-->/.test(headline) || /<!--|-->/.test(detail)) {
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

/** Writes the issue's status comment: updates the existing one, or creates it. The token needs issues: write. Never throws. */
export async function upsertStatusComment(
  target: StatusTarget,
  run: string,
  status: Status,
  fetchImpl: typeof fetch = fetch,
  record?: string,
): Promise<Result<{ readonly id: number; readonly created: boolean }>> {
  void record;
  const text = statusText(status);
  return text.ok ? upsertMarkedComment(target, run, STATUS_STEP, text.value, fetchImpl) : text;
}
/**
 * The record Greenwright keeps in the issue's status comment (see
 * upsertStatusComment), or undefined when there is no status comment or it
 * holds no record. Never throws.
 *
 * Stub: finds none.
 */
export async function findStatusRecord(target: StatusTarget, fetchImpl: typeof fetch = fetch): Promise<Result<string | undefined>> {
  void target;
  void fetchImpl;
  return { ok: true, value: undefined };
}
