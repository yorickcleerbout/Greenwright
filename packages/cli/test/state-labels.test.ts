import { isLabelName } from "@greenwright/github";
import { describe, expect, it } from "vitest";
import { ACTION_LABELS, GREENWRIGHT_LABELS, STATE_LABELS, actionOfLabel, stateLabel } from "../src/state-labels.js";

const HASH = "3f9c2e1a7b4d".padEnd(64, "0");

describe("stateLabel", () => {
  it.each([
    [{ kind: "intake" }, "wright:intake"],
    [{ kind: "needs-info" }, "wright:needs-info"],
    [{ kind: "declined" }, "wright:declined"],
    [{ kind: "baseline" }, "wright:baseline"],
    [{ kind: "blocked", reason: "2 tests fail" }, "wright:blocked"],
    [{ kind: "spec-and-plan" }, "wright:spec"],
    [{ kind: "awaiting-spec-approval", specHash: HASH }, "wright:awaiting-spec-approval"],
    [{ kind: "build", specHash: HASH }, "wright:build"],
    [{ kind: "review", specHash: HASH }, "wright:review"],
    [{ kind: "awaiting-pr-approval", specHash: HASH }, "wright:awaiting-approval"],
    [{ kind: "failed", from: { kind: "build", specHash: HASH }, reason: "x" }, "wright:failed"],
    [{ kind: "cancelled" }, "wright:cancelled"],
  ] as const)("labels %j as %s", (state, label) => {
    expect(stateLabel(state)).toBe(label);
  });

  it("gives a merged issue no state label: its pull request says the rest", () => {
    expect(stateLabel({ kind: "merged" })).toBeUndefined();
  });
});

describe("STATE_LABELS", () => {
  it("lists each state label once, as GitHub takes them: a valid name, a six-digit colour and a short description", () => {
    expect(STATE_LABELS.map((label) => label.name)).toEqual([
      "wright:intake",
      "wright:needs-info",
      "wright:baseline",
      "wright:spec",
      "wright:awaiting-spec-approval",
      "wright:build",
      "wright:review",
      "wright:awaiting-approval",
      "wright:blocked",
      "wright:failed",
      "wright:declined",
      "wright:cancelled",
    ]);
    for (const label of STATE_LABELS) {
      expect(isLabelName(label.name)).toBe(true);
      expect(label.color).toMatch(/^[0-9a-f]{6}$/);
      expect(label.description.length).toBeGreaterThan(0);
      expect(label.description.length).toBeLessThanOrEqual(100);
    }
  });
});

describe("the action labels (ADR-0023)", () => {
  it("are four, each the command of the same name, valid as GitHub takes them", () => {
    expect(ACTION_LABELS.map((label) => label.name)).toEqual(["wright:approve", "wright:revise", "wright:retry", "wright:cancel"]);
    for (const label of ACTION_LABELS) {
      expect(isLabelName(label.name)).toBe(true);
      expect(label.color).toMatch(/^[0-9a-f]{6}$/);
      expect(label.description.length).toBeGreaterThan(0);
      expect(label.description.length).toBeLessThanOrEqual(100);
    }
    expect(["wright:approve", "wright:revise", "wright:retry", "wright:cancel"].map(actionOfLabel)).toEqual(["approve", "revise", "retry", "cancel"]);
  });

  it("are not state labels, and no other label is an action", () => {
    for (const name of ["wright", "wright:status", "wright:build", "wright:cancelled", "Wright:Approve", "bug"]) {
      expect(actionOfLabel(name)).toBeUndefined();
    }
    expect(GREENWRIGHT_LABELS.map((label) => label.name)).toEqual([...STATE_LABELS, ...ACTION_LABELS].map((label) => label.name));
    expect(new Set(GREENWRIGHT_LABELS.map((label) => label.name)).size).toBe(16);
  });
});
