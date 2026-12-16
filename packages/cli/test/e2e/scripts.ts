// The script of a run that goes well, shared by the replays: the spec, the
// plan, the files of each phase, and every agent's answers in order.
import { answers, builds, intakeSays, type Answer } from "./fake-machine.js";
import type { Replay } from "./replay.js";

export const SPEC = {
  title: "Discount codes",
  problem: "Customers cannot pay less with a discount code.",
  acceptance_criteria: [
    { given: "a cart of 50", when: "the code SAVE10 is used", then: "the total is 45" },
    { given: "a cart of 50", when: "an unknown code is used", then: "a RangeError is thrown" },
  ],
};
export const PLAN = {
  tests: [
    { name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: expected src/cart.js to contain SAVE10" },
    { name: "unknown codes are refused", criterion: "AC2", failure: "assertion: expected src/cart.js to contain RangeError" },
  ],
  files: ["src/cart.js"],
  estimate: { tokens: 400_000, minutes: 20 },
};

/** The files each phase writes. Tests are check() lines that pass once src/cart.js holds a text (fake-machine.ts). */
export const RED_1 = { path: "src/discount.test.js", content: 'check("SAVE10 takes 10% off", "src/cart.js", "SAVE10")\n' };
export const GREEN_1 = { path: "src/cart.js", content: "export const total = (cart, code) => (code === 'SAVE10' ? cart.sum * 0.9 : cart.sum);\n" };
export const RED_2 = { path: "src/codes.test.js", content: 'check("unknown codes are refused", "src/cart.js", "RangeError")\n' };
export const GREEN_2 = {
  path: "src/cart.js",
  content:
    "export const total = (cart, code) => {\n  if (code !== undefined && code !== 'SAVE10') throw new RangeError(code);\n  return code === 'SAVE10' ? cart.sum * 0.9 : cart.sum;\n};\n",
};
export const REFACTORED_2 = {
  path: "src/cart.js",
  content:
    "const DISCOUNTS = { SAVE10: 0.9 };\nexport const total = (cart, code) => {\n  if (code !== undefined && !(code in DISCOUNTS)) throw new RangeError(code);\n  return cart.sum * (DISCOUNTS[code] ?? 1);\n};\n",
};

export const PASS = { verdict: "pass", summary: "The change does what the spec asks, with tests that would catch a regression.", findings: [] };

/** The model answers of a run that goes well, agent by agent. */
export function goodRun(): Partial<Record<"intake" | "spec-writer" | "planner" | "builder" | "reviewer", Answer[]>> {
  return {
    intake: [intakeSays({ verdict: "actionable", summary: "A clear feature request: a SAVE10 discount code." })],
    "spec-writer": [answers(SPEC)],
    planner: [answers(PLAN)],
    builder: [
      builds("test(red): SAVE10 takes 10% off", [RED_1]),
      builds("feat(green): SAVE10 takes 10% off", [GREEN_1]),
      builds("refactor: nothing to improve yet", []),
      builds("test(red): unknown codes are refused", [RED_2]),
      builds("feat(green): refuse unknown codes with a RangeError", [GREEN_2]),
      builds("refactor: keep the discounts in one table", [REFACTORED_2]),
    ],
    reviewer: [answers(PASS), answers(PASS)],
  };
}

/** The trailer steps of the commits on the issue's branch. */
export const steps = (run: Replay) => run.github.branchMessages("greenwright/issue-7").map((message) => /step=(\S+)$/m.exec(message)?.[1]);
