import type { Review } from "@greenwright/agents";
import { describe, expect, it } from "vitest";
import { linesInPatch, reviewCheckRun } from "../src/review-publication.js";

const HEAD = "c".repeat(40);
const LENS = { name: "correctness", focus: ["correctness", "security"] };
const BLOCKING = { path: "src/discount.js", line: 12, severity: "blocking" as const, title: "SAVE10 rounds down", detail: "0.045 becomes 0.04; see @maintainer and #3." };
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
