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
    [
      { kind: "build", specHash: HASH },
      { type: "command.approve", specHash: HASH },
    ],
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
      expect(transition({ kind: "awaiting-spec-approval", specHash: HASH }, { type: "command.approve", specHash: HASH.slice(0, 12) })).toEqual({
        ok: true,
        state: { kind: "build", specHash: HASH },
      });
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

    it("goes back to spec writing on /wright revise, with the notes and the spec they revise", () => {
      expect(transition({ kind: "awaiting-spec-approval", specHash: HASH }, { type: "command.revise", notes: "Split AC2." })).toEqual({
        ok: true,
        state: { kind: "spec-and-plan", revision: { notes: "Split AC2.", specHash: HASH } },
      });
    });
  });

  describe("the side roads", () => {
    it.each<[string, IssueState, IssueEvent, IssueState]>([
      ["asks the reporter for more information", { kind: "intake" }, { type: "intake.needs-info" }, { kind: "needs-info" }],
      ["triages again when the reporter replies", { kind: "needs-info" }, { type: "reporter.replied" }, { kind: "intake" }],
      ["declines an issue that is out of scope", { kind: "intake" }, { type: "intake.declined" }, { kind: "declined" }],
      [
        "remembers the questions intake has for the reporter",
        { kind: "intake" },
        { type: "intake.needs-info", questions: ["Which page?"] },
        { kind: "needs-info", questions: ["Which page?"] },
      ],
      [
        "remembers why intake declined",
        { kind: "intake" },
        { type: "intake.declined", reason: "A support question." },
        { kind: "declined", reason: "A support question." },
      ],
      [
        "blocks when the existing tests fail",
        { kind: "baseline" },
        { type: "baseline.red", reason: "2 tests fail" },
        { kind: "blocked", reason: "2 tests fail" },
      ],
      ["checks the baseline again on /wright retry", { kind: "blocked", reason: "2 tests fail" }, { type: "command.retry" }, { kind: "baseline" }],
      [
        "builds again when review asks for changes",
        { kind: "review", specHash: HASH },
        { type: "review.changes-requested" },
        { kind: "build", specHash: HASH },
      ],
      [
        "builds again when the base branch conflicts",
        { kind: "awaiting-pr-approval", specHash: HASH },
        { type: "base.conflicted" },
        { kind: "build", specHash: HASH },
      ],
      [
        "is cancelled when a maintainer closes the pull request without merging it, and remembers which",
        { kind: "awaiting-pr-approval", specHash: HASH },
        { type: "pr.closed", pull: 31 },
        { kind: "cancelled", closedPull: 31 },
      ],
    ])("%s", (_description, state, event, next) => {
      expect(transition(state, event)).toEqual({ ok: true, state: next });
    });
  });

  describe("failing, retrying and cancelling", () => {
    it("remembers where a run failed, and resumes there on /wright retry", () => {
      const building: IssueState = { kind: "build", specHash: HASH };
      const failed = transition(building, { type: "run.failed", reason: "budget exhausted" });

      expect(failed).toEqual({ ok: true, state: { kind: "failed", from: building, reason: "budget exhausted" } });
      expect(failed.ok && transition(failed.state, { type: "command.retry" })).toEqual({ ok: true, state: building });
    });

    it.each<IssueState>([{ kind: "needs-info" }, { kind: "awaiting-spec-approval", specHash: HASH }, { kind: "blocked", reason: "2 tests fail" }])(
      "refuses run.failed while waiting for a person (%j): no work is running",
      (state) => {
        expect(transition(state, { type: "run.failed", reason: "?" })).toMatchObject({ ok: false });
      },
    );

    it.each<IssueState>([
      { kind: "intake" },
      { kind: "needs-info" },
      { kind: "build", specHash: HASH },
      { kind: "awaiting-pr-approval", specHash: HASH },
      { kind: "failed", from: { kind: "build", specHash: HASH }, reason: "budget exhausted" },
    ])("cancels from %j on /wright cancel", (state) => {
      expect(transition(state, { type: "command.cancel" })).toEqual({ ok: true, state: { kind: "cancelled" } });
    });

    it.each<IssueState>([{ kind: "merged" }, { kind: "declined" }, { kind: "cancelled" }])(
      "accepts nothing once the run is over (%j), not even a cancel or a retry",
      (state) => {
        expect(transition(state, { type: "command.cancel" })).toMatchObject({ ok: false });
        expect(transition(state, { type: "command.retry" })).toMatchObject({ ok: false });
      },
    );
  });
});
