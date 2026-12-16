import type { Review } from "@greenwright/agents";
import { describe, expect, it } from "vitest";
import { combinedReview, linesInPatch, reviewCheckRun, tddCheckRun } from "../src/review-publication.js";

const HEAD = "c".repeat(40);
const LENS = { name: "correctness", focus: ["correctness", "security"] };
const BLOCKING = {
  path: "src/discount.js",
  line: 12,
  severity: "blocking" as const,
  title: "SAVE10 rounds down",
  detail: "0.045 becomes 0.04; see @maintainer and #3.",
};
const NIT = { path: "src/discount.test.js", severity: "nit" as const, title: "Name the test after the rule", detail: "It names *the numbers* only." };
const CHANGES: Review = { verdict: "changes-requested", summary: "One rounding bug, see https://example.com.", findings: [BLOCKING, NIT] };

describe("linesInPatch", () => {
  it("gives the head's lines a patch shows, added or unchanged, so inline comments land on the diff", () => {
    const patch = ["@@ -1,3 +1,4 @@", " a", "-b", "+B", "+C", " d", "@@ -10,2 +11,2 @@", " x", "-y", "+Y", "\\ No newline at end of file"].join("\n");
    expect([...linesInPatch(patch)]).toEqual([1, 2, 3, 4, 11, 12]);
  });
});

describe("reviewCheckRun", () => {
  it("is the lens's check run: failure when changes are requested, its findings as annotations, its words as plain text", () => {
    expect(reviewCheckRun({ lens: LENS, review: CHANGES }, HEAD)).toEqual({
      name: "greenwright / review: correctness",
      headSha: HEAD,
      conclusion: "failure",
      title: "Changes requested: 1 blocking finding",
      summary: [
        "One rounding bug, see https:​//example.com.",
        "",
        "- **blocking** `src/discount.js:12`: SAVE10 rounds down",
        "- nit `src/discount.test.js`: Name the test after the rule",
      ].join("\n"),
      annotations: [
        { path: "src/discount.js", line: 12, level: "failure", title: "SAVE10 rounds down", message: "0.045 becomes 0.04; see @maintainer and #3." },
        { path: "src/discount.test.js", line: 1, level: "notice", title: "Name the test after the rule", message: "It names *the numbers* only." },
      ],
    });
  });

  it("is a success with no findings when the review passes", () => {
    expect(reviewCheckRun({ lens: LENS, review: { verdict: "pass", summary: "Does what the spec asks.", findings: [] } }, HEAD)).toMatchObject({
      conclusion: "success",
      title: "Passed",
      summary: "Does what the spec asks.",
      annotations: [],
    });
  });
});

describe("combinedReview", () => {
  const DIFF = [
    { path: "src/discount.js", patch: "@@ -0,0 +1,14 @@\n" + Array.from({ length: 14 }, (_, index) => `+line ${index + 1}`).join("\n") },
    { path: "src/discount.test.js", patch: "@@ -0,0 +1 @@\n+test()" },
  ];
  const TESTS_LENS = { name: "tests", focus: ["tests"] };

  it("puts each finding on a line of the diff inline, the rest in the body with every lens's verdict, as plain text", () => {
    const off = { ...BLOCKING, line: 40, title: "Also rounds 0.055" };
    const review = combinedReview(
      [
        { lens: LENS, review: { ...CHANGES, findings: [BLOCKING, off] } },
        { lens: TESTS_LENS, review: { verdict: "pass", summary: "Good tests.", findings: [NIT] } },
      ],
      DIFF,
      31,
      HEAD,
    );
    expect(review).toEqual({
      pull: 31,
      commitId: HEAD,
      body: [
        "Greenwright's reviewers looked at this pull request:",
        "",
        "- **correctness**: changes requested (2 blocking findings)",
        "- **tests**: passed",
        "",
        "Findings not on a line of the diff:",
        "",
        "- **correctness** · **blocking** `src/discount.js:40`: Also rounds 0.055",
        "- **tests** · nit `src/discount.test.js`: Name the test after the rule",
      ].join("\n"),
      comments: [
        {
          path: "src/discount.js",
          line: 12,
          body: "**correctness** · **blocking**: SAVE10 rounds down\n\n0.045 becomes 0.04; see @\u200Bmaintainer and #\u200B3.",
        },
      ],
    });

    // Nothing to post when no reviewer found anything.
    expect(combinedReview([{ lens: LENS, review: { verdict: "pass", summary: "Fine.", findings: [] } }], DIFF, 31, HEAD)).toBeUndefined();
  });
});

describe("tddCheckRun", () => {
  it("is the build's cycle report: every test of the plan, and the verifier's notes, as plain text", () => {
    const tests = [
      { name: "SAVE10 takes 10% off", criterion: "AC1", failure: "x" },
      { name: "codes are case-sensitive (save10 throws)", criterion: "AC3", failure: "x" },
    ];
    expect(tddCheckRun(HEAD, tests, ["Cycle 2 (red): the new test passes without a change"])).toEqual({
      name: "greenwright / tdd",
      headSha: HEAD,
      conclusion: "success",
      title: "2 tests built test first",
      summary: [
        "Each test of the approved plan was a red commit (its test failing on an assertion) and a green commit (every test passing), each checked by the verifier before it was pushed.",
        "",
        "### Tests",
        "",
        "1. SAVE10 takes 10% off \\(AC1\\)",
        "2. codes are case-sensitive \\(save10 throws\\) \\(AC3\\)",
        "",
        "### Notes",
        "",
        "- Cycle 2 \\(red\\): the new test passes without a change",
      ].join("\n"),
      annotations: [],
    });
  });
});
