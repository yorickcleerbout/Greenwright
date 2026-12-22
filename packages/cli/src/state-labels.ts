// The state labels (ADR-0023): one label per state, mirroring where an issue
// is, so a repository's issue list and boards show it at a glance. They are
// set by Greenwright and never read as instructions: one added or removed by
// anyone else changes nothing, and the next update puts the right one back.
import type { IssueState } from "@greenwright/core";
import type { LabelSpec } from "@greenwright/github";

/**
 * Every state label, as Greenwright creates them in a repository: blues
 * while Greenwright works, orange and green when a person is needed, red
 * when it stopped, grey when it is over.
 */
export const STATE_LABELS: readonly LabelSpec[] = [
  { name: "wright:intake", color: "c5def5", description: "Greenwright is reading this issue" },
  { name: "wright:needs-info", color: "fbca04", description: "Greenwright waits for the reporter to answer its questions" },
  { name: "wright:baseline", color: "bfd4f2", description: "Greenwright is running the existing tests" },
  { name: "wright:spec", color: "d4c5f9", description: "Greenwright is writing the spec and the plan" },
  { name: "wright:awaiting-spec-approval", color: "f9a03f", description: "The spec and plan wait for a maintainer's approval" },
  { name: "wright:build", color: "1d76db", description: "Greenwright is building the approved spec, test first" },
  { name: "wright:review", color: "5319e7", description: "Greenwright's reviewers are reviewing the pull request" },
  { name: "wright:awaiting-approval", color: "0e8a16", description: "The pull request waits for a maintainer to merge it" },
  { name: "wright:blocked", color: "b60205", description: "Stopped by a problem in the repository: fix it, then retry" },
  { name: "wright:failed", color: "d93f0b", description: "The run failed: the status comment says why" },
  { name: "wright:declined", color: "6a737d", description: "Greenwright will not work on this issue" },
  { name: "wright:cancelled", color: "6a737d", description: "Cancelled by a maintainer" },
];

/** The state label for `state`, or undefined for a merged issue: its pull request says the rest. */
export function stateLabel(state: IssueState): string | undefined {
  switch (state.kind) {
    case "spec-and-plan":
      return "wright:spec";
    case "awaiting-pr-approval":
      return "wright:awaiting-approval";
    case "merged":
      return undefined;
    default:
      return `wright:${state.kind}`;
  }
}

/**
 * The labels a maintainer adds to steer a run (ADR-0023): each does what the
 * /wright command of the same name does, for someone with write permission.
 * Greenwright removes the label once it has handled it, and says what
 * happened in the status comment.
 */
export const ACTION_LABELS: readonly LabelSpec[] = [
  { name: "wright:approve", color: "2ea44f", description: "Approve the spec and plan Greenwright waits on, as they are now" },
  { name: "wright:revise", color: "fef2c0", description: "Revise the spec with your comments written since it was posted" },
  { name: "wright:retry", color: "0075ca", description: "Run the stage that failed or was blocked again" },
  { name: "wright:cancel", color: "e4e669", description: "Stop Greenwright on this issue" },
];

/** The label that starts a run, unless `start` or `watch` is told another. */
export const DEFAULT_LABEL = "wright";

/** The labels that are Greenwright's own: the state labels, then the action labels. */
export const GREENWRIGHT_LABELS: readonly LabelSpec[] = [...STATE_LABELS, ...ACTION_LABELS];

/** Every label Greenwright creates in a repository: the one that starts a run, called `trigger`, then the state labels and the action labels. */
export function greenwrightLabels(trigger: string = DEFAULT_LABEL): readonly LabelSpec[] {
  return [{ name: trigger, color: "2ea44f", description: "Greenwright turns this issue into a reviewed pull request" }, ...GREENWRIGHT_LABELS];
}

/** The actions, by their label's name. */
const ACTIONS: ReadonlyMap<string, "approve" | "revise" | "retry" | "cancel"> = new Map([
  ["wright:approve", "approve"],
  ["wright:revise", "revise"],
  ["wright:retry", "retry"],
  ["wright:cancel", "cancel"],
]);

/** The action a label asks for, or undefined when it is not an action label (exactly, as GitHub keeps the name). */
export function actionOfLabel(name: string): "approve" | "revise" | "retry" | "cancel" | undefined {
  return ACTIONS.get(name);
}
