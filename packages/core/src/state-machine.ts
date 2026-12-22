// The life of one issue in Greenwright, as a state machine: every state the
// issue can be in, every event that can happen to it, and which event leads
// from which state to which. Pure: no I/O, no clock, no GitHub.

/** The states a run can wait in or work in (Section 4 of the architecture). */
export type IssueState =
  | { readonly kind: "intake" }
  | { readonly kind: "needs-info"; readonly questions?: readonly string[] }
  | { readonly kind: "declined"; readonly reason?: string }
  | { readonly kind: "baseline" }
  | { readonly kind: "blocked"; readonly reason: string }
  | { readonly kind: "spec-and-plan"; readonly revision?: Revision }
  | { readonly kind: "awaiting-spec-approval"; readonly specHash: string }
  | { readonly kind: "build"; readonly specHash: string }
  | { readonly kind: "review"; readonly specHash: string }
  | { readonly kind: "awaiting-pr-approval"; readonly specHash: string }
  | { readonly kind: "merged" }
  | { readonly kind: "failed"; readonly from: WorkingState; readonly reason: string }
  /** By a maintainer; `closedPull` is the pull request they closed without merging, when that is how. */
  | { readonly kind: "cancelled"; readonly closedPull?: number };

/** A maintainer's /wright revise: what to change, and the spec it changes (by its hash). */
export interface Revision {
  readonly notes: string;
  readonly specHash: string;
}

/** States in which Greenwright is doing work, so a run can fail there and be retried. */
export type WorkingState = Extract<IssueState, { kind: "intake" | "baseline" | "spec-and-plan" | "build" | "review" }>;

/** Everything that can happen to a run: results of Greenwright's own work, and human actions. */
export type IssueEvent =
  | { readonly type: "intake.actionable" }
  | { readonly type: "intake.needs-info"; readonly questions?: readonly string[] }
  | { readonly type: "intake.declined"; readonly reason?: string }
  | { readonly type: "reporter.replied" }
  | { readonly type: "baseline.green" }
  | { readonly type: "baseline.red"; readonly reason: string }
  | { readonly type: "spec.ready"; readonly specHash: string; readonly needsApproval: boolean }
  | { readonly type: "command.approve"; readonly specHash: string }
  | { readonly type: "command.revise"; readonly notes: string }
  | { readonly type: "command.retry" }
  | { readonly type: "command.cancel" }
  | { readonly type: "pr.opened" }
  | { readonly type: "review.passed" }
  | { readonly type: "review.changes-requested" }
  | { readonly type: "base.conflicted" }
  | { readonly type: "pr.merged" }
  | { readonly type: "pr.closed"; readonly pull: number }
  | { readonly type: "run.failed"; readonly reason: string };

/** The new state, or why the event does not apply to the current state. */
export type Transition = { readonly ok: true; readonly state: IssueState } | { readonly ok: false; readonly error: string };

/** States after which nothing more happens: the run is over. */
const FINISHED: ReadonlySet<IssueState["kind"]> = new Set(["merged", "declined", "cancelled"]);

/** Whether a run in `state` is over: merged, declined or cancelled. */
export function isFinished(state: IssueState): boolean {
  return FINISHED.has(state.kind);
}

/** Applies `event` to `state`. Never throws: an event that does not fit is refused. */
export function transition(state: IssueState, event: IssueEvent): Transition {
  // Once a run is over, nothing changes it again, not even a cancel or a retry.
  if (isFinished(state)) {
    return refuse(state, event);
  }
  // A maintainer can stop any run that is not over yet.
  if (event.type === "command.cancel") {
    return to({ kind: "cancelled" });
  }
  // A run can only fail where work is happening; the failure remembers where,
  // so that /wright retry can resume there.
  if (event.type === "run.failed") {
    return isWorking(state) ? to({ kind: "failed", from: state, reason: event.reason }) : refuse(state, event);
  }
  switch (state.kind) {
    case "intake":
      if (event.type === "intake.actionable") return to({ kind: "baseline" });
      // What intake told the author stays with the issue, for its status comment.
      if (event.type === "intake.needs-info") return to({ kind: "needs-info", ...(event.questions === undefined ? {} : { questions: event.questions }) });
      if (event.type === "intake.declined") return to({ kind: "declined", ...(event.reason === undefined ? {} : { reason: event.reason }) });
      break;
    case "baseline":
      if (event.type === "baseline.green") return to({ kind: "spec-and-plan" });
      if (event.type === "baseline.red") return to({ kind: "blocked", reason: event.reason });
      break;
    case "spec-and-plan":
      if (event.type === "spec.ready") {
        return event.needsApproval ? to({ kind: "awaiting-spec-approval", specHash: event.specHash }) : to({ kind: "build", specHash: event.specHash });
      }
      break;
    case "awaiting-spec-approval":
      if (event.type === "command.approve") return approve(state.specHash, event.specHash);
      // The notes, and which spec they are about, go to the spec writer.
      if (event.type === "command.revise") return to({ kind: "spec-and-plan", revision: { notes: event.notes, specHash: state.specHash } });
      break;
    case "build":
      if (event.type === "pr.opened") return to({ kind: "review", specHash: state.specHash });
      break;
    case "review":
      if (event.type === "review.passed") return to({ kind: "awaiting-pr-approval", specHash: state.specHash });
      if (event.type === "review.changes-requested") return to({ kind: "build", specHash: state.specHash });
      break;
    case "awaiting-pr-approval":
      if (event.type === "pr.merged") return to({ kind: "merged" });
      // Closing it is a maintainer's no: the run is over (ADR-0024).
      if (event.type === "pr.closed") return to({ kind: "cancelled", closedPull: event.pull });
      if (event.type === "base.conflicted") return to({ kind: "build", specHash: state.specHash });
      break;
    case "needs-info":
      if (event.type === "reporter.replied") return to({ kind: "intake" });
      break;
    case "blocked":
      if (event.type === "command.retry") return to({ kind: "baseline" });
      break;
    case "failed":
      if (event.type === "command.retry") return to(state.from);
      break;
    case "merged":
    case "declined":
    case "cancelled":
      break;
    default:
      // If a new state is added to IssueState without a case here, this line
      // stops compiling: `state` would no longer be `never`.
      return assertNever(state);
  }
  return refuse(state, event);
}

/** The shortest prefix of a spec hash an approval may use: the 12 characters shown to maintainers. */
const MIN_APPROVAL_PREFIX = 12;

/**
 * An approval names the spec it approves (ADR-0005). It counts only for the
 * spec that is waiting: the full hash, or at least its first 12 characters.
 */
function approve(waiting: string, approved: string): Transition {
  if (approved.length < MIN_APPROVAL_PREFIX || !waiting.startsWith(approved)) {
    return {
      ok: false,
      error: `the approval for spec ${approved} does not match the spec waiting for approval (${waiting.slice(0, MIN_APPROVAL_PREFIX)})`,
    };
  }
  return to({ kind: "build", specHash: waiting });
}

function assertNever(value: never): never {
  throw new Error(`unexpected state ${JSON.stringify(value)}`);
}

function isWorking(state: IssueState): state is WorkingState {
  return ["intake", "baseline", "spec-and-plan", "build", "review"].includes(state.kind);
}

function to(state: IssueState): Transition {
  return { ok: true, state };
}

function refuse(state: IssueState, event: IssueEvent): Transition {
  return { ok: false, error: `${event.type} does not apply to an issue in ${state.kind}` };
}
