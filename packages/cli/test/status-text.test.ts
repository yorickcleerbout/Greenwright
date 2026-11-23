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

describe("statusFor with the cost so far", () => {
  const BUILD = { kind: "build" as const, specHash: HASH };

  it("ends with what the AI models have used for the issue, all runs together", () => {
    expect(statusFor(BUILD, { tokens: 12345, costUsd: 0.4321 }).detail).toMatch(/\n\nAI models used for this issue so far: 12,345 tokens, \$0\.43\.$/);
  });

  it("says less than a cent, rather than $0.00, for a small cost that is not nothing", () => {
    expect(statusFor(BUILD, { tokens: 300, costUsd: 0.002 }).detail).toContain("300 tokens, less than $0.01.");
  });

  it("shows nothing used as nothing", () => {
    expect(statusFor(BUILD, { tokens: 0, costUsd: 0 }).detail).toContain("0 tokens, $0.00.");
  });

  it("says nothing about cost when watch runs without the model proxy", () => {
    expect(statusFor(BUILD).detail).not.toContain("AI models used");
  });
});