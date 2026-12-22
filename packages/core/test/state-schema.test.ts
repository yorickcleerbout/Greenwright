import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { IssueStateSchema } from "../src/index.js";
import { state } from "./arbitraries.js";

describe("IssueStateSchema", () => {
  it("accepts every state, unchanged, after a trip through JSON", () => {
    fc.assert(
      fc.property(state, (s) => {
        expect(IssueStateSchema.safeParse(JSON.parse(JSON.stringify(s)))).toEqual({ success: true, data: s });
      }),
    );
  });

  it.each([
    [{ kind: "needs-info", questions: ["Which page?", "Which browser?"] }],
    [{ kind: "declined", reason: "A support question." }],
    [{ kind: "spec-and-plan", revision: { notes: "Split AC2.", specHash: "a".repeat(64) } }],
    [{ kind: "cancelled", closedPull: 31 }],
    [{ kind: "failed", from: { kind: "spec-and-plan", revision: { notes: "Split AC2.", specHash: "a".repeat(64) } }, reason: "x" }],
  ])("accepts what intake told the author, a maintainer's revise notes, and the pull request they closed: %o", (value) => {
    expect(IssueStateSchema.safeParse(value)).toEqual({ success: true, data: value });
  });

  it.each([
    ["more than 5 questions", { kind: "needs-info", questions: ["a", "b", "c", "d", "e", "f"] }],
    ["an empty question", { kind: "needs-info", questions: [""] }],
    ["a reason that is too long", { kind: "declined", reason: "x".repeat(501) }],
    ["revise notes that are too long", { kind: "spec-and-plan", revision: { notes: "x".repeat(4001), specHash: "a".repeat(64) } }],
    ["empty revise notes", { kind: "spec-and-plan", revision: { notes: "", specHash: "a".repeat(64) } }],
    ["a closed pull request that is not a number of one", { kind: "cancelled", closedPull: 0 }],
    ["an unknown kind", { kind: "exploded" }],
    ["an extra field", { kind: "intake", note: "hello" }],
    ["a missing field", { kind: "build" }],
    ["a failure that would resume into a finished state", { kind: "failed", from: { kind: "merged" }, reason: "x" }],
  ])("refuses %s", (_description, value) => {
    expect(IssueStateSchema.safeParse(value).success).toBe(false);
  });
});
