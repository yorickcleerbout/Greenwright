import { describe, expect, it } from "vitest";
import { transition, type IssueEvent, type IssueState, type Transition } from "../src/index.js";

const HASH = "3f9c2e1a7b4d".padEnd(64, "0");

/** Applies events one after another; stops at the first refusal. */
function run(events: readonly IssueEvent[], from: IssueState = { kind: "intake" }): Transition {
  let result: Transition = { ok: true, state: from };
  for (const event of events) {
    if (!result.ok) {
      return result;
    }
    result = transition(result.state, event);
  }
  return result;
}

describe("transition", () => {
  it("takes an issue from intake to merged, with a human approving the spec", () => {
    expect(
      run([
        { type: "intake.actionable" },
        { type: "baseline.green" },
        { type: "spec.ready", specHash: HASH, needsApproval: true },
        { type: "command.approve", specHash: HASH },
        { type: "pr.opened" },
        { type: "review.passed" },
        { type: "pr.merged" },
      ]),
    ).toEqual({ ok: true, state: { kind: "merged" } });
  });

  it.each<[IssueState, IssueEvent]>([
    [{ kind: "intake" }, { type: "pr.merged" }],
    [{ kind: "build", specHash: HASH }, { type: "command.approve", specHash: HASH }],
    [{ kind: "awaiting-spec-approval", specHash: HASH }, { type: "pr.opened" }],
  ])("refuses an event that does not fit the state (%j, %j)", (state, event) => {
    expect(transition(state, event)).toEqual({
      ok: false,
      error: `${event.type} does not apply to an issue in ${state.kind}`,
    });
  });

  describe("the spec gate", () => {
    it("goes straight to build when the spec needs no approval", () => {
      expect(transition({ kind: "spec-and-plan" }, { type: "spec.ready", specHash: HASH, needsApproval: false })).toEqual({
        ok: true,
        state: { kind: "build", specHash: HASH },
      });
    });

    it("accepts an approval by the 12-character prefix shown in the approval request", () => {
      expect(
        transition({ kind: "awaiting-spec-approval", specHash: HASH }, { type: "command.approve", specHash: HASH.slice(0, 12) }),
      ).toEqual({ ok: true, state: { kind: "build", specHash: HASH } });
    });

    it.each([
      ["another spec", "000000000000"],
      ["a prefix shorter than 12 characters", HASH.slice(0, 11)],
    ])("refuses an approval for %s (ADR-0005)", (_description, approved) => {
      expect(transition({ kind: "awaiting-spec-approval", specHash: HASH }, { type: "command.approve", specHash: approved })).toMatchObject({
        ok: false,
        error: expect.stringContaining("does not match"),
      });
    });

    it("goes back to spec writing on /wright revise", () => {
      expect(transition({ kind: "awaiting-spec-approval", specHash: HASH }, { type: "command.revise" })).toEqual({
        ok: true,
        state: { kind: "spec-and-plan" },
      });
    });
  });
});