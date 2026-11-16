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

/**
 * The id of the issue's status comment, or undefined if there is none yet.
 *
 * Stub: finds nothing.
 */
export async function findStatusComment(
  _target: StatusTarget,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<number | undefined>> {
  return { ok: false, error: "not implemented yet" };
}