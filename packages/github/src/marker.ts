// Idempotency markers (ADR-0007): a hidden stamp on everything Greenwright
// writes to GitHub, saying which run and which step wrote it. Before writing,
// Greenwright looks for its own stamp; finding it means "already done", so a
// retried step never posts the same comment twice.
import type { Result } from "./result.js";

/** Which run, on which issue, at which step wrote something. */
/**
 * HTML comment syntax in text Greenwright writes to GitHub, which would let
 * that text fake a marker, or hide one (or anything after it) from readers:
 * a comment's start, and its end in both spellings HTML knows, "-->" and
 * "--!>". Text that has any of them is refused, never written.
 */
export const HTML_COMMENT = /<!--|--!?>/;

export interface Marker {
  /** The run's id: lower-case letters and digits. */
  readonly run: string;
  readonly issue: number;
  /** The step, e.g. "spec.r2": lower-case letters, digits, "." and "-". */
  readonly step: string;
}

const RUN = /^[a-z0-9]{4,32}$/;
const STEP = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/**
 * The marker as an HTML comment, invisible when GitHub renders the text.
 * Only plain values are allowed, so no value can end the comment early
 * ("-->") or make two markers look like one.
 */
export function renderMarker(marker: Marker): Result<string> {
  if (!RUN.test(marker.run) || !STEP.test(marker.step) || !Number.isSafeInteger(marker.issue) || marker.issue <= 0) {
    return { ok: false, error: `not a valid marker: ${JSON.stringify(marker)}` };
  }
  return { ok: true, value: `<!-- greenwright:v1 run=${marker.run} issue=${marker.issue} step=${marker.step} -->` };
}


/** Exactly what renderMarker writes, and nothing looser. */
const MARKER = /<!-- greenwright:v1 run=([a-z0-9]{4,32}) issue=([1-9][0-9]{0,15}) step=([a-z0-9][a-z0-9.-]{0,63}) -->/g;

/**
 * The marker in a text Greenwright wrote, or undefined if there is none.
 * A text with more than one marker (say, a comment quoting another one) is
 * ambiguous, so it counts as having none.
 */
export function findMarker(body: string): Marker | undefined {
  const found = [...body.matchAll(MARKER)];
  const [match] = found;
  if (found.length !== 1 || match === undefined) {
    return undefined;
  }
  const [, run = "", issue = "", step = ""] = match;
  const marker = { run, issue: Number(issue), step };
  // Read back only what could have been written: anything else is not ours.
  return renderMarker(marker).ok ? marker : undefined;
}


/** A comment as GitHub returns it: who wrote it, and what it says. */
export interface CommentLike {
  readonly body: string;
  readonly author: string;
}

/**
 * The marker on a comment, but only if the App itself wrote the comment.
 * Anyone can paste a marker into their own comment; GitHub shows the App's
 * comments as written by "<slug>[bot]", a name no person can take.
 */
export function findOwnMarker(comment: CommentLike, appSlug: string): Marker | undefined {
  return comment.author === `${appSlug}[bot]` ? findMarker(comment.body) : undefined;
}