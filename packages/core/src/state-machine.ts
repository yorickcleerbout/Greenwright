// The life of one issue in Greenwright, as a state machine: every state the
// issue can be in, every event that can happen to it, and which event leads
// from which state to which. Pure: no I/O, no clock, no GitHub.

/** The states a run can wait in or work in (Section 4 of the architecture). */
export type IssueState =
  | { readonly kind: "intake" }
  | { readonly kind: "needs-info" }
  | { readonly kind: "declined" }
  | { readonly kind: "baseline" }
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "spec-and-plan" }
  | { readonly kind: "awaiting-spec-approval"; readonly specHash: string }
  | { readonly kind: "build"; readonly specHash: string }
  | { readonly kind: "review"; readonly specHash: string }
  | { readonly kind: "awaiting-pr-approval"; readonly specHash: string }
  | { readonly kind: "merged" }
  | { readonly kind: "failed"; readonly from: WorkingState; readonly reason: string }
  | { readonly kind: "cancelled" };

/** States in which Greenwright is doing work, so a run can fail there and be retried. */
export type WorkingState = Extract<IssueState, { kind: "intake" | "baseline" | "spec-and-plan" | "build" | "review" }>;

/** Everything that can happen to a run: results of Greenwright's own work, and human actions. */
export type IssueEvent =
  | { readonly type: "intake.actionable" }
  | { readonly type: "intake.needs-info" }
  | { readonly type: "intake.declined" }
  | { readonly type: "reporter.replied" }
  | { readonly type: "baseline.green" }
  | { readonly type: "baseline.red"; readonly reason: string }
  | { readonly type: "spec.ready"; readonly specHash: string; readonly needsApproval: boolean }
  | { readonly type: "command.approve"; readonly specHash: string }
  | { readonly type: "command.revise" }
  | { readonly type: "command.retry" }
  | { readonly type: "command.cancel" }
  | { readonly type: "pr.opened" }
  | { readonly type: "review.passed" }
  | { readonly type: "review.changes-requested" }
  | { readonly type: "base.conflicted" }
  | { readonly type: "pr.merged" }
  | { readonly type: "run.failed"; readonly reason: string };

/** The new state, or why the event does not apply to the current state. */
export type Transition =
  | { readonly ok: true; readonly state: IssueState }
  | { readonly ok: false; readonly error: string };

/**
 * Applies `event` to `state`.
 *
 * Stub: refuses every event.
 */
export function transition(state: IssueState, event: IssueEvent): Transition {
  return { ok: false, error: `${event.type} does not apply to an issue in ${state.kind}` };
}