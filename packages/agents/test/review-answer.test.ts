import { describe, expect, it } from "vitest";
import { parseReviewAnswer } from "../src/index.js";

/** A finished Messages response whose answer is `value` as JSON. */
const json = (value: unknown) => ({
  type: "message",
  role: "assistant",
  stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(value) }],
});

const BLOCKING = { path: "src/discount.js", line: 12, severity: "blocking", title: "SAVE10 rounds down", detail: "0.045 becomes 0.04, not 0.05 as AC2 asks." };
const NIT = { path: "src/discount.test.js", severity: "nit", title: "Name the test after the rule", detail: "It names the numbers only." };

describe("parseReviewAnswer", () => {
  it("reads a review that asks for changes, with its findings", () => {
    expect(parseReviewAnswer(json({ verdict: "changes-requested", summary: "One rounding bug.", findings: [BLOCKING, NIT] }))).toEqual({
      ok: true,
      value: { verdict: "changes-requested", summary: "One rounding bug.", findings: [BLOCKING, NIT] },
    });
  });

  it("cleans the texts: invisible characters out, a title on one line", () => {
    const parsed = parseReviewAnswer(json({ verdict: "pass", summary: "Fine.​", findings: [{ ...NIT, title: "Name\nthe test" }] }));
    expect(parsed).toEqual({ ok: true, value: { verdict: "pass", summary: "Fine.", findings: [{ ...NIT, title: "Name the test" }] } });
  });

  it("refuses a verdict that does not match the findings: changes requested exactly when one is blocking", () => {
    expect(parseReviewAnswer(json({ verdict: "pass", summary: "x", findings: [BLOCKING] }))).toEqual({
      ok: false,
      error: 'the review\'s verdict is "pass", but it has a blocking finding',
    });
    expect(parseReviewAnswer(json({ verdict: "changes-requested", summary: "x", findings: [NIT] }))).toEqual({
      ok: false,
      error: 'the review\'s verdict is "changes-requested", but none of its findings is blocking',
    });
  });

  it("refuses a finding that is not about a plain file of the repository, and more than 20 findings", () => {
    for (const path of ["../etc/passwd", "/etc/passwd", "src\\\\x.js", "", ".git/config"]) {
      expect(parseReviewAnswer(json({ verdict: "pass", summary: "x", findings: [{ ...NIT, path }] }))).toMatchObject({ ok: false });
    }
    expect(parseReviewAnswer(json({ verdict: "pass", summary: "x", findings: Array.from({ length: 21 }, () => NIT) }))).toEqual({
      ok: false,
      error: "the model's answer is not in the expected form (at findings: at most 20 items)",
    });
  });
});
