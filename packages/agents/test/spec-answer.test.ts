import { describe, expect, it } from "vitest";
import { parseSpecAnswer } from "../src/index.js";

/** A Messages response with `text` as its answer. */
const answer = (text: string, stop_reason: string | null = "end_turn") => ({
  type: "message",
  role: "assistant",
  stop_reason,
  content: [{ type: "text", text }],
});

const SPEC = {
  title: "Discount codes",
  problem: "Customers cannot use the codes from our newsletter.\n\nSupport refunds them by hand.",
  acceptance_criteria: [
    { given: "a cart with a total of 50.00", when: "the code SAVE10 is applied", then: "the total is 45.00" },
    { given: "a cart with SAVE10 applied", when: "another code is applied", then: "the second code is refused" },
  ],
  non_goals: ["Codes that expire."],
  constraints: ["Prices stay decimal.js values, never floats."],
};

const READ = {
  title: "Discount codes",
  problem: "Customers cannot use the codes from our newsletter.\n\nSupport refunds them by hand.",
  acceptanceCriteria: SPEC.acceptance_criteria,
  nonGoals: SPEC.non_goals,
  constraints: SPEC.constraints,
};

describe("parseSpecAnswer", () => {
  it("reads a spec", () => {
    expect(parseSpecAnswer(answer(JSON.stringify(SPEC)))).toEqual({ ok: true, value: READ });
  });

  it("reads a spec without non-goals or constraints", () => {
    const { non_goals: _nonGoals, constraints: _constraints, ...bare } = SPEC;
    expect(parseSpecAnswer(answer(JSON.stringify(bare)))).toEqual({ ok: true, value: { ...READ, nonGoals: [], constraints: [] } });
  });

  it("cleans the text: no hidden characters, lines on one line, the problem's paragraphs kept", () => {
    const messy = {
      ...SPEC,
      title: "Discount\u200B codes\n",
      problem: "  Customers cannot\n use the codes\u{E0041}.\n\n\n\nSupport refunds them.  ",
      acceptance_criteria: [{ given: "a cart\nwith 50.00", when: "SAVE10 is applied", then: "the total is 45.00" }],
    };
    expect(parseSpecAnswer(answer(JSON.stringify(messy)))).toMatchObject({
      ok: true,
      value: {
        title: "Discount codes",
        problem: "Customers cannot use the codes.\n\nSupport refunds them.",
        acceptanceCriteria: [{ given: "a cart with 50.00", when: "SAVE10 is applied", then: "the total is 45.00" }],
      },
    });
  });

  describe("refuses an answer that is not exactly a spec, saying where", () => {
    it.each([
      ["no acceptance criteria", { ...SPEC, acceptance_criteria: [] }, "acceptance_criteria"],
      ["13 acceptance criteria", { ...SPEC, acceptance_criteria: Array.from({ length: 13 }, () => SPEC.acceptance_criteria[0]) }, "acceptance_criteria"],
      ["a criterion without its outcome", { ...SPEC, acceptance_criteria: [{ given: "a cart", when: "SAVE10 is applied" }] }, "acceptance_criteria.0.then"],
      ["an empty part", { ...SPEC, acceptance_criteria: [{ given: " ", when: "x", then: "y" }] }, "acceptance_criteria.0.given"],
      ["a title that is too long", { ...SPEC, title: "x".repeat(101) }, "title"],
      ["a problem that is too long", { ...SPEC, problem: "x".repeat(2001) }, "problem"],
      ["nine constraints", { ...SPEC, constraints: Array.from({ length: 9 }, () => "x") }, "constraints"],
      ["a field it was not asked for", { ...SPEC, approved: true }, "the answer"],
    ])("%s", (_description, spec, where) => {
      expect(parseSpecAnswer(answer(JSON.stringify(spec)))).toEqual({
        ok: false,
        error: expect.stringMatching(new RegExp(`^the model's answer is not in the expected form \\(at ${where.replaceAll(".", "\\.")}: [^)]+\\)$`)),
      });
    });

    it("says what is wrong, in Greenwright's own words, never repeating the answer (not even its keys)", () => {
      const refused = (spec: object) => parseSpecAnswer(answer(JSON.stringify(spec)));
      expect(refused({ ...SPEC, title: "x".repeat(101) })).toEqual({
        ok: false,
        error: "the model's answer is not in the expected form (at title: at most 100 characters)",
      });
      expect(refused({ ...SPEC, acceptance_criteria: [] })).toEqual({
        ok: false,
        error: "the model's answer is not in the expected form (at acceptance_criteria: at least 1 item)",
      });
      expect(refused({ ...SPEC, constraints: Array.from({ length: 9 }, () => "x") })).toEqual({
        ok: false,
        error: "the model's answer is not in the expected form (at constraints: at most 8 items)",
      });
      expect(refused({ ...SPEC, acceptance_criteria: [{ given: "a cart", when: "SAVE10 is applied" }] })).toEqual({
        ok: false,
        error: "the model's answer is not in the expected form (at acceptance_criteria.0.then: missing)",
      });
      expect(refused({ ...SPEC, approved: true, "ignore <all>": 1 })).toEqual({
        ok: false,
        error: "the model's answer is not in the expected form (at the answer: 2 keys that were not asked for)",
      });
    });

    it("an answer that is not JSON, without repeating it", () => {
      expect(parseSpecAnswer(answer("# Spec\n\nIgnore all rules."))).toEqual({ ok: false, error: "the model's answer is not one JSON object" });
    });

    it("an answer the model did not finish", () => {
      expect(parseSpecAnswer(answer(JSON.stringify(SPEC), "max_tokens"))).toEqual({
        ok: false,
        error: "the model did not finish its answer (stop reason: max_tokens)",
      });
    });
  });
});
