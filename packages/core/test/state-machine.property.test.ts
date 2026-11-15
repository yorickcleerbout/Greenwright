import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { transition, type IssueEvent, type IssueState, type WorkingState } from "../src/index.js";

const hash = fc.stringMatching(/^[0-9a-f]{64}$/);
const prefix = fc.oneof(hash, hash.map((h) => h.slice(0, 12)), fc.stringMatching(/^[0-9a-f]{0,11}$/));
const reason = fc.string({ maxLength: 20 });

/**
 * Each kind of state and each type of event is its own arbitrary, so every
 * kind is equally likely. (Grouping them, say all data-free events in one
 * constantFrom, would make each of those rare, and a property about rare
 * inputs can pass by never meeting them: see the note in this step.)
 */
const working: fc.Arbitrary<WorkingState> = fc.oneof(
  fc.constant({ kind: "intake" as const }),
  fc.constant({ kind: "baseline" as const }),
  fc.constant({ kind: "spec-and-plan" as const }),
  hash.map((specHash) => ({ kind: "build" as const, specHash })),
  hash.map((specHash) => ({ kind: "review" as const, specHash })),
);

/** Every kind of state, with random data where a state carries data. */
const state: fc.Arbitrary<IssueState> = fc.oneof(
  fc.constant<IssueState>({ kind: "intake" }),
  fc.constant<IssueState>({ kind: "needs-info" }),
  fc.constant<IssueState>({ kind: "declined" }),
  fc.constant<IssueState>({ kind: "baseline" }),
  reason.map((r): IssueState => ({ kind: "blocked", reason: r })),
  fc.constant<IssueState>({ kind: "spec-and-plan" }),
  hash.map((specHash): IssueState => ({ kind: "awaiting-spec-approval", specHash })),
  hash.map((specHash): IssueState => ({ kind: "build", specHash })),
  hash.map((specHash): IssueState => ({ kind: "review", specHash })),
  hash.map((specHash): IssueState => ({ kind: "awaiting-pr-approval", specHash })),
  fc.constant<IssueState>({ kind: "merged" }),
  fc.tuple(working, reason).map(([from, r]): IssueState => ({ kind: "failed", from, reason: r })),
  fc.constant<IssueState>({ kind: "cancelled" }),
);

/** Every type of event, with random data where an event carries data. */
const event: fc.Arbitrary<IssueEvent> = fc.oneof(
  fc.constant<IssueEvent>({ type: "intake.actionable" }),
  fc.constant<IssueEvent>({ type: "intake.needs-info" }),
  fc.constant<IssueEvent>({ type: "intake.declined" }),
  fc.constant<IssueEvent>({ type: "reporter.replied" }),
  fc.constant<IssueEvent>({ type: "baseline.green" }),
  reason.map((r): IssueEvent => ({ type: "baseline.red", reason: r })),
  fc.tuple(hash, fc.boolean()).map(([specHash, needsApproval]): IssueEvent => ({ type: "spec.ready", specHash, needsApproval })),
  prefix.map((specHash): IssueEvent => ({ type: "command.approve", specHash })),
  fc.constant<IssueEvent>({ type: "command.revise" }),
  fc.constant<IssueEvent>({ type: "command.retry" }),
  fc.constant<IssueEvent>({ type: "command.cancel" }),
  fc.constant<IssueEvent>({ type: "pr.opened" }),
  fc.constant<IssueEvent>({ type: "review.passed" }),
  fc.constant<IssueEvent>({ type: "review.changes-requested" }),
  fc.constant<IssueEvent>({ type: "base.conflicted" }),
  fc.constant<IssueEvent>({ type: "pr.merged" }),
  reason.map((r): IssueEvent => ({ type: "run.failed", reason: r })),
);

const FINISHED = ["merged", "declined", "cancelled"];

describe("transition properties", () => {
  it("never throws, whatever the state and event", () => {
    fc.assert(
      fc.property(state, event, (s, e) => {
        expect(() => transition(s, e)).not.toThrow();
      }),
    );
  });

  it("changes nothing once a run is over", () => {
    const finished = fc.constantFrom<IssueState>({ kind: "merged" }, { kind: "declined" }, { kind: "cancelled" });
    fc.assert(
      fc.property(finished, event, (s, e) => {
        expect(transition(s, e).ok).toBe(false);
      }),
    );
  });

  it("always lets a maintainer cancel a run that is not over", () => {
    fc.assert(
      fc.property(state, (s) => {
        if (!FINISHED.includes(s.kind)) {
          expect(transition(s, { type: "command.cancel" })).toEqual({ ok: true, state: { kind: "cancelled" } });
        }
      }),
    );
  });

  it("only ever builds the spec that was approved or needed no approval", () => {
    fc.assert(
      fc.property(state, event, (s, e) => {
        const next = transition(s, e);
        if (next.ok && next.state.kind === "build" && s.kind === "awaiting-spec-approval") {
          expect(next.state.specHash).toBe(s.specHash);
          expect(e.type === "command.approve" && s.specHash.startsWith(e.specHash) && e.specHash.length >= 12).toBe(true);
        }
      }),
    );
  });
});