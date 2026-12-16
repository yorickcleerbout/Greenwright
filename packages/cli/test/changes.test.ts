import { describe, expect, it } from "vitest";
import { compareIssues } from "../src/changes.js";

const issue = (number: number, title = `Issue ${number}`) => ({
  number,
  title,
  url: `https://github.com/acme/shop/issues/${number}`,
  author: "dana",
});

describe("compareIssues", () => {
  it("finds issues that got the label and issues that lost it", () => {
    expect(compareIssues([issue(1), issue(2)], [issue(2), issue(3)])).toEqual({
      added: [issue(3)],
      removed: [issue(1)],
    });
  });

  it("sees no change when nothing changed", () => {
    expect(compareIssues([issue(1)], [issue(1)])).toEqual({ added: [], removed: [] });
  });

  it("treats a renamed issue as the same issue", () => {
    expect(compareIssues([issue(1, "Old title")], [issue(1, "New title")])).toEqual({ added: [], removed: [] });
  });
});
