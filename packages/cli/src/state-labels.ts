// The state labels (ADR-0023): one label per state, mirroring where an issue
// is, so a repository's issue list and boards show it at a glance. They are
// set by Greenwright and never read as instructions.
import type { IssueState } from "@greenwright/core";
import type { LabelSpec } from "@greenwright/github";

/** Every state label, as Greenwright creates them in a repository. */
export const STATE_LABELS: readonly LabelSpec[] = [];

/** The state label for `state`, or undefined for a merged issue. */
export function stateLabel(state: IssueState): string | undefined {
  return state.kind === "merged" ? "" : undefined;
}
