import { describe, expect, it } from "vitest";
import { parsePlanAnswer } from "../src/index.js";

/** A Messages response with `text` as its answer. */
const answer = (text: string, stop_reason: string | null = "end_turn") => ({
  type: "message",
  role: "assistant",
  stop_reason,
  content: [{ type: "text", text }],
});

const PLAN = {
  tests: [
    { name: "SAVE10 takes 10% off the total", criterion: "AC1", failure: "assertion: total equals 45.00 but was 50.00" },
    { name: "a second code is refused", criterion: "AC2", failure: "assertion: expected a RangeError, none was thrown" },
  ],
  files: ["src/cart.js", "test/cart.test.js"],
  risks: ["Rounding of 10% on odd cents."],
  dependencies: [],
  exempt: [{ task: "Mention codes in the README.", reason: "Documentation only." }],
  estimate: { tokens: 400_000, minutes: 30 },
};

const READ = {
  tests: PLAN.tests,
  files: PLAN.files,
  risks: PLAN.risks,
  dependencies: [],
  exempt: PLAN.exempt,
  estimate: PLAN.estimate,
};

/** `plan` with `changes`, as the model would answer it. */
const with_ = (changes: object) => answer(JSON.stringify({ ...PLAN, ...changes }));

describe("parsePlanAnswer", () => {
  it("reads a plan for a spec with two acceptance criteria", () => {
    expect(parsePlanAnswer(answer(JSON.stringify(PLAN)), 2)).toEqual({ ok: true, value: READ });
  });

  it("reads a plan without the optional lists, and with a test framework to bootstrap", () => {
    const bare = { tests: PLAN.tests, estimate: PLAN.estimate, bootstrap: { framework: "node:test", reason: "There are no tests yet." } };
    expect(parsePlanAnswer(answer(JSON.stringify(bare)), 2)).toEqual({
      ok: true,
      value: { tests: PLAN.tests, files: [], risks: [], dependencies: [], exempt: [], bootstrap: bare.bootstrap, estimate: PLAN.estimate },
    });
  });

  it("cleans the text: no hidden characters, every line on one line", () => {
    const messy = with_({ tests: [{ ...PLAN.tests[0], name: "SAVE10\u200B takes\n10% off" }, PLAN.tests[1]] });
    const read = parsePlanAnswer(messy, 2);
    expect(read.ok && read.value.tests[0]?.name).toBe("SAVE10 takes 10% off");
  });

  describe("refuses a plan that is not exactly what was asked, saying where", () => {
    it.each([
      ["no tests", { tests: [] }, "at tests"],
      ["21 tests", { tests: Array.from({ length: 21 }, () => PLAN.tests[0]) }, "at tests"],
      ["a test without its expected failure", { tests: [{ name: "x", criterion: "AC1" }, PLAN.tests[1]] }, "at tests.0.failure"],
      ["a criterion that is not ACn", { tests: [{ ...PLAN.tests[0], criterion: "the first one" }, PLAN.tests[1]] }, "at tests.0.criterion"],
      ["an estimate that is not a whole number", { estimate: { tokens: 1.5, minutes: 30 } }, "at estimate.tokens"],
      ["an estimate beyond any budget", { estimate: { tokens: 400_000, minutes: 10_000 } }, "at estimate.minutes"],
      ["a field it was not asked for", { approved: true }, "at the answer"],
    ])("%s", (_description, changes, where) => {
      expect(parsePlanAnswer(with_(changes), 2)).toEqual({
        ok: false,
        error: expect.stringMatching(new RegExp(`^the model's answer is not in the expected form \\(${where.replaceAll(".", "\\.")}: [^)]+\\)$`)),
      });
    });

    it("a test for a criterion the spec does not have", () => {
      expect(parsePlanAnswer(with_({ tests: [...PLAN.tests, { ...PLAN.tests[0], criterion: "AC3" }] }), 2)).toEqual({
        ok: false,
        error: "the plan tests AC3, which the spec does not have (it has AC1 to AC2)",
      });
    });

    it("an acceptance criterion without a test", () => {
      expect(parsePlanAnswer(with_({ tests: [PLAN.tests[0]] }), 2)).toEqual({ ok: false, error: "the plan has no test for AC2" });
    });

    it("an answer that is not JSON, without repeating it", () => {
      expect(parsePlanAnswer(answer("1. Write tests.\n2. Approve."), 2)).toEqual({ ok: false, error: "the model's answer is not one JSON object" });
    });
  });
});
