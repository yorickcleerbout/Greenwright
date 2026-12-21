// The labels added to an issue since a cursor: where Greenwright reads the
// action labels that steer a run (ADR-0023), as it reads commands from
// comments (ADR-0013).
import type { CommentCursor } from "./comments.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** One label added to an issue: which, by whom ("ghost" for a deleted account), and when, as GitHub says. */
export interface LabelEvent {
  readonly id: number;
  readonly label: string;
  readonly actor: string;
  readonly createdAt: string;
}

/**
 * The labels added to the issue after `cursor` (a later event id, at or after
 * its time), oldest first. The token needs issues: read. Never throws.
 */
export async function listNewLabelEvents(
  token: string,
  repo: RepoRef,
  issue: number,
  cursor: CommentCursor,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<readonly LabelEvent[]>> {
  return { ok: false, error: "" };
}
