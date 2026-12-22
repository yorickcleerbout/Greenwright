// Generators for states and events, shared by the property tests of this package.
import fc from "fast-check";
import type { IssueEvent, IssueState, WorkingState } from "../src/index.js";

export const hash = fc.stringMatching(/^[0-9a-f]{64}$/);
const prefix = fc.oneof(
  hash,
  hash.map((h) => h.slice(0, 12)),
  fc.stringMatching(/^[0-9a-f]{0,11}$/),
);
const reason = fc.string({ maxLength: 20 });
const notes = fc.string({ minLength: 1, maxLength: 40 });

/**
 * Each kind of state and each type of event is its own arbitrary, so every
 * kind is equally likely. (Grouping them, say all data-free events in one
 * constantFrom, would make each of those rare, and a property about rare
 * inputs can pass by never meeting them: see the note in this step.)
 */
export const working: fc.Arbitrary<WorkingState> = fc.oneof(
  fc.constant({ kind: "intake" as const }),
  fc.constant({ kind: "baseline" as const }),
  fc.constant({ kind: "spec-and-plan" as const }),
  fc.tuple(notes, hash).map(([n, specHash]) => ({ kind: "spec-and-plan" as const, revision: { notes: n, specHash } })),
  hash.map((specHash) => ({ kind: "build" as const, specHash })),
  hash.map((specHash) => ({ kind: "review" as const, specHash })),
);

/** Every kind of state, with random data where a state carries data. */
export const state: fc.Arbitrary<IssueState> = fc.oneof(
  fc.constant<IssueState>({ kind: "intake" }),
  fc.constant<IssueState>({ kind: "needs-info" }),
  fc.constant<IssueState>({ kind: "declined" }),
  fc.constant<IssueState>({ kind: "baseline" }),
  reason.map((r): IssueState => ({ kind: "blocked", reason: r })),
  fc.constant<IssueState>({ kind: "spec-and-plan" }),
  fc.tuple(notes, hash).map(([n, specHash]): IssueState => ({ kind: "spec-and-plan", revision: { notes: n, specHash } })),
  hash.map((specHash): IssueState => ({ kind: "awaiting-spec-approval", specHash })),
  hash.map((specHash): IssueState => ({ kind: "build", specHash })),
  hash.map((specHash): IssueState => ({ kind: "review", specHash })),
  hash.map((specHash): IssueState => ({ kind: "awaiting-pr-approval", specHash })),
  fc.constant<IssueState>({ kind: "merged" }),
  fc.tuple(working, reason).map(([from, r]): IssueState => ({ kind: "failed", from, reason: r })),
  fc.constant<IssueState>({ kind: "cancelled" }),
  fc.integer({ min: 1 }).map((closedPull): IssueState => ({ kind: "cancelled", closedPull })),
);

/** Every type of event, with random data where an event carries data. */
export const event: fc.Arbitrary<IssueEvent> = fc.oneof(
  fc.constant<IssueEvent>({ type: "intake.actionable" }),
  fc.constant<IssueEvent>({ type: "intake.needs-info" }),
  fc.constant<IssueEvent>({ type: "intake.declined" }),
  fc.constant<IssueEvent>({ type: "reporter.replied" }),
  fc.constant<IssueEvent>({ type: "baseline.green" }),
  reason.map((r): IssueEvent => ({ type: "baseline.red", reason: r })),
  fc.tuple(hash, fc.boolean()).map(([specHash, needsApproval]): IssueEvent => ({ type: "spec.ready", specHash, needsApproval })),
  prefix.map((specHash): IssueEvent => ({ type: "command.approve", specHash })),
  notes.map((n): IssueEvent => ({ type: "command.revise", notes: n })),
  fc.constant<IssueEvent>({ type: "command.retry" }),
  fc.constant<IssueEvent>({ type: "command.cancel" }),
  fc.constant<IssueEvent>({ type: "pr.opened" }),
  fc.constant<IssueEvent>({ type: "review.passed" }),
  fc.constant<IssueEvent>({ type: "review.changes-requested" }),
  fc.constant<IssueEvent>({ type: "base.conflicted" }),
  fc.constant<IssueEvent>({ type: "pr.merged" }),
  fc.integer({ min: 1 }).map((pull): IssueEvent => ({ type: "pr.closed", pull })),
  reason.map((r): IssueEvent => ({ type: "run.failed", reason: r })),
);
