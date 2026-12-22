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

  it("shows a failed run's reason as plain text: it can quote test names and failures that a model or the repository wrote", () => {
    // A verifier problem, as a run's failure reason, naming a test a model wrote.
    const reason =
      'cycle 2 (green) was refused 3 times: @acme/maintainers see https://evil.example <!-- greenwright:v1 run=x issue=7 step=pr --> fails: "boom"';
    const status = statusFor({ kind: "failed", from: { kind: "build", specHash: HASH }, reason });
    expect(status.detail).not.toContain("@acme");
    expect(status.detail).not.toContain("https://evil");
    expect(status.detail).not.toContain("<!--");
    // So the comment can still be written, rather than refused for an HTML comment.
    expect(renderStatusComment(status, "7f3a9c", 7)).toMatchObject({ ok: true });
  });

  it("says when an issue waits for its turn, before what the models used", () => {
    const usage = { tokens: 2_400, costUsd: 0.01 };
    const one = statusFor({ kind: "intake" }, usage, undefined, { maxRuns: 1 });
    expect(one.headline).toBe("Picked up");
    expect(one.detail).toBe(
      [
        "Greenwright has picked up this issue and will read it next. Nothing is needed from you yet.",
        "",
        "Waiting for its turn: this machine runs the agents of 1 issue at a time, across every repository it serves.",
        "",
        "AI models used for this issue so far: 2,400 tokens, $0.01.",
      ].join("\n"),
    );
    expect(statusFor({ kind: "spec-and-plan" }, undefined, undefined, { maxRuns: 2 }).detail).toMatch(
      /\n\nWaiting for its turn: this machine runs the agents of 2 issues at a time, across every repository it serves\.$/,
    );
  });

  it("says what the last action label did, after the wait and before the cost (ADR-0023)", () => {
    const usage = { tokens: 2_400, costUsd: 0.01 };
    const status = statusFor(
      { kind: "build", specHash: "3f9c2e1a7b4d".padEnd(64, "0") },
      usage,
      undefined,
      { maxRuns: 2 },
      "approved by wanda with the `wright:approve` label",
    );
    expect(status.detail.split("\n\n").slice(-3)).toEqual([
      "Waiting for its turn: this machine runs the agents of 2 issues at a time, across every repository it serves.",
      "Last action: approved by wanda with the `wright:approve` label.",
      "AI models used for this issue so far: 2,400 tokens, $0.01.",
    ]);
    expect(
      statusFor({ kind: "intake" }, undefined, undefined, undefined, "`wright:retry` from tara refused: it needs write permission (triage)").detail,
    ).toMatch(/\n\nLast action: `wright:retry` from tara refused: it needs write permission \(triage\)\.$/);
  });

  it("tells how to resume a failed run", () => {
    const status = statusFor({ kind: "failed", from: { kind: "baseline" }, reason: "the baseline agent failed: no sandbox" });
    expect(status.headline).toBe("Failed during baseline");
    expect(status.detail).toContain("the baseline agent failed: no sandbox");
    expect(status.detail).toContain(
      "Add the `wright:retry` label to resume where it stopped, or `wright:cancel` to stop; the comments `/wright retry` and `/wright cancel` do the same.",
    );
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
    { kind: "cancelled", closedPull: 31 },
  ] as const)("gives $kind a status that can be written as a status comment", (state) => {
    expect(renderStatusComment(statusFor(state), "7f3a9c", 7)).toMatchObject({ ok: true });
  });
});

describe("statusFor once a run is cancelled", () => {
  it("says which pull request was closed, when that is what ended it, and how to have the issue worked on again", () => {
    // A finished issue stays finished, whatever its labels: only a new issue starts a new run.
    const again = "This issue's run is over: to have Greenwright try again, open a new issue.";
    expect(statusFor({ kind: "cancelled", closedPull: 31 })).toEqual({
      headline: "Cancelled",
      detail: `Pull request #31 was closed without merging, so this run was cancelled. ${again}`,
    });
    expect(statusFor({ kind: "cancelled" })).toEqual({ headline: "Cancelled", detail: `This run was cancelled. ${again}` });
  });
});

describe("statusFor while the change is built and reviewed", () => {
  it("says the change is built test first, with each commit verified, and that nothing is needed yet", () => {
    const status = statusFor({ kind: "build", specHash: HASH });
    expect(status.headline).toBe("Building");
    expect(status.detail).toContain("test first");
    expect(status.detail).toContain("verified before it is pushed");
    expect(status.detail).toContain("Nothing is needed from you yet.");
    expect(status.detail).not.toContain("stand-ins");
  });

  it("says the reviewers are reading the pull request, each with its own check run", () => {
    const status = statusFor({ kind: "review", specHash: HASH });
    expect(status.headline).toBe("Reviewing");
    expect(status.detail).toContain("check run");
    expect(status.detail).not.toContain("stand-ins");
  });

  it("says the pull request is ready for a maintainer to review and merge, with the spec it was built from", () => {
    const status = statusFor({ kind: "awaiting-pr-approval", specHash: HASH });
    expect(status.headline).toBe("Waiting for pull request approval");
    expect(status.detail).toContain("spec `3f9c2e1a7b4d`");
    expect(status.detail).toContain("review and merge it");
    expect(status.detail).not.toContain("stand-ins");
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

  it("shows the issue's limits next to what was used, when they are given", () => {
    expect(statusFor(BUILD, { tokens: 2_600_000, costUsd: 8.2 }, { maxTokens: 3_000_000, maxCostUsd: 40 }).detail).toMatch(
      /\n\nAI models used for this issue so far: 2,600,000 of 3,000,000 tokens, \$8\.20 of \$40\.00\.$/,
    );
  });

  it("says nothing about cost when watch runs without the model proxy", () => {
    expect(statusFor(BUILD).detail).not.toContain("AI models used");
  });
});

describe("statusFor around the baseline", () => {
  it("says the existing tests are being checked, and that nothing is needed yet", () => {
    expect(statusFor({ kind: "baseline" })).toEqual({
      headline: "Checking the existing tests",
      detail: "Greenwright is running the existing tests on the default branch, in a sandbox without network access. Nothing is needed from you yet.",
    });
  });

  it("shows why the issue is blocked, in the baseline's own words, and how to try again", () => {
    const reason = "The existing tests fail on the default branch (commit `0a1b2c3`): 1 of 3 failed.\n\n- cart.test.ts › totals";
    expect(statusFor({ kind: "blocked", reason })).toEqual({
      headline: "Blocked",
      detail: `${reason}\n\nFix this on the default branch, then add the \`wright:retry\` label, or comment \`/wright retry\`.`,
    });
  });
});

describe("statusFor around the spec", () => {
  it("says the spec and plan are being written from the code, and that nothing is needed yet", () => {
    expect(statusFor({ kind: "spec-and-plan" })).toEqual({
      headline: "Writing the spec",
      detail:
        "Greenwright is writing the spec and the plan, reading the code in sandboxes that can reach nothing but the AI model. Nothing is needed from you yet.",
    });
  });

  it("points to the spec comment, and says how to approve the spec or ask for changes", () => {
    expect(statusFor({ kind: "awaiting-spec-approval", specHash: HASH })).toEqual({
      headline: "Waiting for spec approval",
      detail: [
        "The spec and plan are ready (spec `3f9c2e1a7b4d`): read them in Greenwright's spec comment on this issue.",
        "",
        "Someone with write access can approve them by adding the `wright:approve` label, or by commenting:",
        "",
        "`/wright approve 3f9c2e1a7b4d`",
        "",
        "To ask for changes, write them in a comment and add the `wright:revise` label, or comment `/wright revise <what to change>`.",
      ].join("\n"),
    });
  });
});

describe("statusFor with what intake told the author", () => {
  it("lists intake's questions, as plain text that pings and links nobody, and says how to answer", () => {
    const { headline, detail } = statusFor({ kind: "needs-info", questions: ["Which page?", "Ask @octocat, or see <!-- x -->"] });
    expect(headline).toBe("Needs more information");
    expect(detail).toContain("\n\n- Which page?\n- Ask @\u200Boctocat, or see &lt;\\!-- x --&gt;\n\n");
    expect(detail).toContain("Answer them in a comment on this issue");
  });

  it("gives intake's reason for declining, as plain text", () => {
    expect(statusFor({ kind: "declined", reason: "A *support* question, see #12." }).detail).toBe(
      "Greenwright will not work on this issue.\n\nWhy: A \\*support\\* question, see #\u200B12.",
    );
  });
});
