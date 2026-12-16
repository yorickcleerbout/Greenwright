import { describe, expect, it } from "vitest";
import { lastPushedStep, pushedFixRounds } from "../src/resume.js";

const RUN = "7f851d692d4b";
const commit = (step: string, run = RUN) => `x: y\n\nGreenwright-Run: ${run} step=${step}\n`;

describe("lastPushedStep", () => {
  it("is the last step of a branch whose every commit is a step of this spec's build, in order, and nothing otherwise", () => {
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.green")], RUN, 8)).toEqual({ cycle: 1, phase: "green" });
    // Cycles 2 and 3 needed no green commit, cycle 4 none at all.
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.green"), commit("cycle2.red"), commit("cycle3.red"), commit("cycle5.red")], RUN, 8)).toEqual({
      cycle: 5,
      phase: "red",
    });

    // Nothing for a branch it cannot carry on from:
    // Empty; another spec's run; a commit without a trailer; out of order; a green without its red; past the plan's last cycle.
    expect(lastPushedStep([], RUN, 8)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red", "0123456789ab")], RUN, 8)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), "fix: by hand\n"], RUN, 8)).toBeUndefined();
    expect(lastPushedStep([commit("cycle2.red"), commit("cycle1.red")], RUN, 8)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle2.green")], RUN, 8)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.green"), commit("cycle1.green")], RUN, 8)).toBeUndefined();
    expect(lastPushedStep([commit("cycle9.red")], RUN, 8)).toBeUndefined();
  });
});

describe("refactor commits on the branch", () => {
  it("follow their cycle's green commit, and are where a build carries on from; anywhere else, the branch cannot be carried on", () => {
    const refactored = [commit("cycle1.red"), commit("cycle1.green"), commit("cycle1.refactor"), commit("cycle2.red"), commit("cycle2.green")];
    expect(lastPushedStep(refactored, RUN, 3)).toEqual({ cycle: 2, phase: "green" });
    expect(lastPushedStep(refactored.slice(0, 3), RUN, 3)).toEqual({ cycle: 1, phase: "refactor" });
    expect(pushedFixRounds([...refactored, commit("fix1.1.red")], RUN)).toBe(1);

    // A refactor without its cycle's green, twice, or of another cycle:
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.refactor")], RUN, 3)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.green"), commit("cycle1.refactor"), commit("cycle1.refactor")], RUN, 3)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.green"), commit("cycle2.refactor")], RUN, 3)).toBeUndefined();
  });
});

describe("review fixes on the branch", () => {
  const PLAN = [commit("cycle1.red"), commit("cycle1.green"), commit("cycle2.red")];

  it("come after the plan's cycles, round by round, count as rounds of fixes, and must be in order", () => {
    const fixed = [...PLAN, commit("fix1.1.red"), commit("fix1.1.green"), commit("fix1.2.red"), commit("fix2.1.red"), commit("fix2.1.green")];
    expect(lastPushedStep(fixed, RUN, 2)).toEqual({ cycle: 2, phase: "red" });
    expect(pushedFixRounds(fixed, RUN)).toBe(2);
    expect(pushedFixRounds(PLAN, RUN)).toBe(0);

    // Out of order, they make the branch one Greenwright cannot carry on from:
    expect(lastPushedStep([commit("fix1.1.red"), ...PLAN], RUN, 2)).toBeUndefined();
    expect(lastPushedStep([...PLAN, commit("fix1.1.green")], RUN, 2)).toBeUndefined();
    expect(lastPushedStep([...PLAN, commit("fix2.1.red"), commit("fix1.1.red")], RUN, 2)).toBeUndefined();
    expect(lastPushedStep([...PLAN, commit("fix1.2.red"), commit("fix1.1.red")], RUN, 2)).toBeUndefined();
    expect(lastPushedStep([...PLAN, commit("fix1.1.red"), commit("cycle3.red")], RUN, 3)).toBeUndefined();
  });
});

describe("adjust commits on the branch", () => {
  it("follow their cycle's or fix's red commit, or another adjust, before its green; the build carries on with that green", () => {
    const adjusted = [
      commit("cycle1.red"),
      commit("cycle1.adjust"),
      commit("cycle1.adjust"),
      commit("cycle1.green"),
      commit("cycle2.red"),
      commit("cycle2.adjust"),
    ];
    expect(lastPushedStep(adjusted, RUN, 3)).toEqual({ cycle: 2, phase: "adjust" });
    expect(lastPushedStep(adjusted.slice(0, 4), RUN, 3)).toEqual({ cycle: 1, phase: "green" });
    expect(pushedFixRounds([...adjusted, commit("fix1.1.red"), commit("fix1.1.adjust"), commit("fix1.1.green")], RUN)).toBe(1);

    // An adjust without its red, after its green, or of another cycle or fix:
    expect(lastPushedStep([commit("cycle1.adjust")], RUN, 3)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle1.green"), commit("cycle1.adjust")], RUN, 3)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("cycle2.adjust")], RUN, 3)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("fix1.1.adjust")], RUN, 3)).toBeUndefined();
    expect(lastPushedStep([commit("cycle1.red"), commit("fix1.1.red"), commit("fix1.2.adjust")], RUN, 3)).toBeUndefined();
  });
});
