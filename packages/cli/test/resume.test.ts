import { describe, expect, it } from "vitest";
import { lastPushedStep } from "../src/resume.js";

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
