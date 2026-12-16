import { describe, expect, it } from "vitest";
import { createRunTokens, type Grant } from "../src/index.js";

const START = Date.UTC(2026, 10, 19, 12, 0, 0);
const GRANT: Grant = {
  runId: "run-7f3a9c",
  agent: "builder",
  models: ["claude-sonnet-test"],
  budget: { maxTokens: 100_000, maxCostUsd: 5 },
  expiresAtMs: START + 60 * 60_000,
};

/** A fake clock that moves only when told to. */
function fakeClock() {
  let time = START;
  return { now: () => time, advance: (ms: number) => (time += ms) };
}

describe("createRunTokens", () => {
  it("issues a token that leads back to its grant", () => {
    const tokens = createRunTokens(fakeClock().now);
    const token = tokens.issue(GRANT);
    expect(token).toMatch(/^gwr_[A-Za-z0-9_-]{43}$/);
    expect(tokens.check(token)).toEqual(GRANT);
  });

  it("issues a different token every time", () => {
    const tokens = createRunTokens(fakeClock().now);
    expect(tokens.issue(GRANT)).not.toBe(tokens.issue(GRANT));
  });

  it.each(["", "gwr_short", `gwr_${"A".repeat(43)}`, "sk-ant-api03-not-a-run-token"])("knows nothing of %j", (token) => {
    const tokens = createRunTokens(fakeClock().now);
    tokens.issue(GRANT);
    expect(tokens.check(token)).toBeUndefined();
  });

  it("stops a token once it expires", () => {
    const clock = fakeClock();
    const tokens = createRunTokens(clock.now);
    const token = tokens.issue(GRANT);
    clock.advance(60 * 60_000);
    expect(tokens.check(token)).toBeUndefined();
  });

  it("ends every token of a run when the run is revoked, and only those", () => {
    const tokens = createRunTokens(fakeClock().now);
    const first = tokens.issue(GRANT);
    const second = tokens.issue({ ...GRANT, agent: "reviewer" });
    const other = tokens.issue({ ...GRANT, runId: "run-other" });

    tokens.revoke("run-7f3a9c");
    expect([tokens.check(first), tokens.check(second)]).toEqual([undefined, undefined]);
    expect(tokens.check(other)).toMatchObject({ runId: "run-other" });
  });
});
