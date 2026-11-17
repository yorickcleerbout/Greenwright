import { describe, expect, it } from "vitest";
import { renderStatusComment } from "@greenwright/github";
import { statusFor } from "../src/status-text.js";

const HASH = "3f9c2e1a7b4d".padEnd(64, "0");

describe("statusFor", () => {
  it("shows the exact command to approve a waiting spec, with its 12-character hash", () => {
    const status = statusFor({ kind: "awaiting-spec-approval", specHash: HASH });
    expect(status.headline).toBe("Waiting for spec approval");
    expect(status.detail).toContain("`/wright approve 3f9c2e1a7b4d`");
  });

  it("tells how to resume a failed run", () => {
    const status = statusFor({ kind: "failed", from: { kind: "baseline" }, reason: "the baseline agent failed: no sandbox" });
    expect(status.headline).toBe("Failed during baseline");
    expect(status.detail).toContain("the baseline agent failed: no sandbox");
    expect(status.detail).toContain("`/wright retry`");
  });

  it.each([
    { kind: "intake" },
    { kind: "needs-info" },
    { kind: "declined" },
    { kind: "baseline" },
    { kind: "blocked", reason: "2 tests fail" },
    { kind: "spec-and-plan" },
    { kind: "awaiting-spec-approval", specHash: HASH },
    { kind: "build", specHash: HASH },
    { kind: "review", specHash: HASH },
    { kind: "awaiting-pr-approval", specHash: HASH },
    { kind: "merged" },
    { kind: "failed", from: { kind: "build", specHash: HASH }, reason: "budget exhausted" },
    { kind: "cancelled" },
  ] as const)("gives $kind a status that can be written as a status comment", (state) => {
    expect(renderStatusComment(statusFor(state), "7f3a9c", 7)).toMatchObject({ ok: true });
  });
});