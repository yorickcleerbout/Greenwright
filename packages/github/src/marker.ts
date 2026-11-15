// Idempotency markers (ADR-0007): a hidden stamp on everything Greenwright
// writes to GitHub, saying which run and which step wrote it. Before writing,
// Greenwright looks for its own stamp; finding it means "already done", so a
// retried step never posts the same comment twice.
import type { Result } from "./result.js";

/** Which run, on which issue, at which step wrote something. */
export interface Marker {
  /** The run's id: lower-case letters and digits. */
  readonly run: string;
  readonly issue: number;
  /** The step, e.g. "spec.r2": lower-case letters, digits, "." and "-". */
  readonly step: string;
}

/**
 * The marker as an HTML comment, invisible when GitHub renders the text.
 *
 * Stub: refuses every marker.
 */
export function renderMarker(_marker: Marker): Result<string> {
  return { ok: false, error: "not implemented yet" };
}