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

/**
 * The text of the status comment, ending with its marker.
 *
 * Stub: refuses.
 */
export function renderStatusComment(_status: Status, _run: string, _issue: number): Result<string> {
  return { ok: false, error: "not implemented yet" };
}