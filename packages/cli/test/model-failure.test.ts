import { describe, expect, it } from "vitest";
import { describeModelFailure } from "../src/model-failure.js";

const proxy = (message: string) => ({ type: "error", error: { type: "greenwright_proxy", message } });

describe("describeModelFailure", () => {
  it("says the run ran out of time when the proxy no longer accepts its token, and which limit that is", () => {
    expect(describeModelFailure(401, proxy("no valid run token"))).toBe(
      "the model proxy no longer accepts this run's token: the run took longer than its time limit (limits.max_runtime_minutes)",
    );
  });

  it("gives the model proxy's own reason for refusing a request, which is Greenwright's own text", () => {
    expect(describeModelFailure(429, proxy("the run's budget of 10 USD is spent"))).toBe(
      "the model proxy refused the request: the run's budget of 10 USD is spent",
    );
    expect(describeModelFailure(429, proxy("the run has 9000 tokens left, fewer than max_tokens 32000"))).toBe(
      "the model proxy refused the request: the run has 9000 tokens left, fewer than max_tokens 32000",
    );
    // Anything else falls back to the status alone.
    expect(describeModelFailure(429, { error: "spent" })).toBe("the model proxy answered HTTP 429");
    expect(describeModelFailure(429, proxy("line one\nline two"))).toBe("the model proxy answered HTTP 429");
    expect(describeModelFailure(429, proxy("x".repeat(301)))).toBe("the model proxy answered HTTP 429");
    expect(describeModelFailure(500, { type: "error", error: { type: "Not A Type!", message: "m" } })).toBe("the model proxy answered HTTP 500");
    expect(describeModelFailure(502, null)).toBe("the model proxy answered HTTP 502");
  });

  it("names the provider's error type, never its message, after the proxy's retries", () => {
    expect(describeModelFailure(529, { type: "error", error: { type: "overloaded_error", message: "Overloaded <script>" } })).toBe(
      "the model provider answered HTTP 529 (overloaded_error), also after the model proxy's retries",
    );
  });
});
