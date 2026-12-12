import { describe, expect, it } from "vitest";
import { PROVIDER_RETRIES, retryDelay } from "../src/index.js";

describe("retryDelay", () => {
  it("retries a busy or failing provider four times, within two minutes, waiting at most a minute", () => {
    expect(PROVIDER_RETRIES).toEqual({ maxRetries: 4, baseDelayMs: 2000, maxDelayMs: 60_000, windowMs: 120_000 });
  });

  it("retries only what may work next time: a busy, failing or unreachable provider, never a wrong request", () => {
    const retried = [408, 429, 500, 502, 503, 504, 529];
    const final = [400, 401, 403, 404, 413, 422];
    expect(retried.map((status) => retryDelay({ status }, 1, 0, 0.5))).toEqual(retried.map(() => 1500));
    expect(retryDelay({}, 1, 0, 0.5)).toBe(1500);
    expect(final.map((status) => retryDelay({ status }, 1, 0, 0.5))).toEqual(final.map(() => undefined));
  });

  it("doubles the wait each retry, with jitter between half and all of it", () => {
    expect([1, 2, 3, 4].map((retry) => retryDelay({ status: 529 }, retry, 0, 0))).toEqual([1000, 2000, 4000, 8000]);
    expect([1, 2, 3, 4].map((retry) => retryDelay({ status: 529 }, retry, 0, 0.999_999))).toEqual([2000, 4000, 8000, 16_000]);
    // and gives up after the last retry
    expect(retryDelay({ status: 529 }, 5, 0, 0.5)).toBeUndefined();
  });

  it("waits as long as the provider's retry-after says, in seconds", () => {
    expect(retryDelay({ status: 429, retryAfter: "7" }, 1, 0, 0.5)).toBe(7000);
    expect(retryDelay({ status: 429, retryAfter: "0.5" }, 1, 0, 0.5)).toBe(500);
  });

  it("does not wait for a provider that asks for more than a minute, or says something it cannot read", () => {
    expect(retryDelay({ status: 429, retryAfter: "61" }, 1, 0, 0.5)).toBeUndefined();
    expect(retryDelay({ status: 429, retryAfter: "soon" }, 1, 0, 0.5)).toBe(1500);
  });

  it("follows the provider's x-should-retry over the status", () => {
    expect(retryDelay({ status: 529, shouldRetry: "false" }, 1, 0, 0.5)).toBeUndefined();
    expect(retryDelay({ status: 409, shouldRetry: "true" }, 1, 0, 0.5)).toBe(1500);
  });

  it("starts no retry that would begin more than two minutes after the first attempt", () => {
    expect(retryDelay({ status: 529 }, 1, 118_000, 0.5)).toBe(1500);
    expect(retryDelay({ status: 529 }, 1, 119_000, 0.5)).toBeUndefined();
    expect(retryDelay({}, 1, 10 * 60_000, 0.5)).toBeUndefined();
  });
});
