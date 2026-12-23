import type { MergeFacts } from "@greenwright/github";
import { describe, expect, it } from "vitest";
import { mergeViewOf } from "../src/merge-view.js";

const TDD = { name: "greenwright / tdd", state: "passed", own: true } as const;
const FACTS: MergeFacts = {
  pull: 31,
  headSha: "a".repeat(40),
  base: "main",
  defaultBranch: "main",
  draft: false,
  commits: 6,
  files: 4,
  additions: 120,
  deletions: 8,
  mergeable: true,
  mergeState: "clean",
  checks: [TDD, { name: "build", state: "passed", own: false }],
  moreChecks: false,
  rules: { requiredChecks: [], requiredApprovals: 0 },
  methods: ["merge", "squash"],
};
const problemOf = (facts: Partial<MergeFacts>) => mergeViewOf({ ...FACTS, ...facts }).problem;

describe("mergeViewOf (ADR-0025)", () => {
  it("lets a person merge what is up to date, checked by Greenwright, and passed everything else that ran", () => {
    expect(mergeViewOf(FACTS)).toEqual({
      pull: 31,
      headSha: "a".repeat(40),
      base: "main",
      commits: 6,
      files: 4,
      additions: 120,
      deletions: 8,
      checks: [
        { name: "greenwright / tdd", state: "passed" },
        { name: "build", state: "passed" },
      ],
      method: "merge",
    });
    // Commit hooks of GitHub Enterprise: they run after a merge.
    expect(problemOf({ mergeState: "has_hooks" })).toBeUndefined();
    expect(mergeViewOf({ ...FACTS, methods: ["squash"] })).toMatchObject({ method: "squash" });
  });

  it("does not, and says why, when a check failed or still runs, required or not", () => {
    const failed = { name: "lint", state: "failed", own: false } as const;
    const running = { name: "e2e", state: "running", own: false } as const;
    expect(problemOf({ checks: [TDD, running, failed, { ...failed, name: "docs" }] })).toBe("these checks failed: lint, docs");
    expect(problemOf({ checks: [TDD, failed] })).toBe("this check failed: lint");
    expect(problemOf({ checks: [TDD, running] })).toBe("this check still runs: e2e");
    // An older kind of check, which only shows in what GitHub makes of all of them.
    expect(problemOf({ mergeState: "unstable" })).toBe("a check failed, or still runs");
    expect(problemOf({ moreChecks: true })).toBe("it has more checks than Greenwright reads");
  });

  it("does not when Greenwright did not check its newest commit, whoever else says it did", () => {
    const why = "Greenwright did not check its newest commit: someone else pushed it";
    expect(problemOf({ checks: [{ name: "build", state: "passed", own: false }] })).toBe(why);
    expect(problemOf({ checks: [{ ...TDD, own: false }] })).toBe(why);
  });

  it("does not when a check the branch requires has not started", () => {
    const requiredChecks = [{ context: "greenwright / tdd", integrationId: 1 }, { context: "build" }, { context: "deploy preview" }];
    expect(problemOf({ rules: { requiredChecks, requiredApprovals: 0 } })).toBe("main requires a check that has not started: deploy preview");
  });

  it("does not when GitHub would refuse, and says what to do about it", () => {
    expect(problemOf({ draft: true })).toBe("it is a draft");
    expect(problemOf({ base: "release/1.x" })).toBe("it goes to release/1.x, not to main");
    expect(problemOf({ mergeable: false, mergeState: "dirty" })).toBe("it conflicts with main: solve that on GitHub");
    expect(problemOf({ mergeable: undefined, mergeState: "unknown" })).toBe("GitHub is still working out whether it conflicts with main");
    expect(problemOf({ mergeState: "behind" })).toBe("main has moved on, and its rules ask for a branch that is up to date: update it on GitHub");
    expect(problemOf({ mergeState: "blocked" })).toBe("the rules for main are not met yet");
    expect(problemOf({ mergeState: "blocked", rules: { requiredChecks: [], requiredApprovals: 1 } })).toBe(
      "the rules for main are not met yet: they ask for 1 approving review, which is given on GitHub",
    );
    expect(problemOf({ rules: { requiredChecks: [], requiredApprovals: 0, mergeQueue: true } })).toBe("main has a merge queue: add it to the queue on GitHub");
    expect(problemOf({ methods: [] })).toBe("the repository's settings and the rules for main leave no way to merge it");
    // Something GitHub adds later: not taken for a yes.
    expect(problemOf({ mergeState: "paused" })).toBe("GitHub does not say it can be merged");
  });
});
