import { describe, expect, it } from "vitest";
import { GITHUB_RETRIES, callGitHub, withGitHubRetries } from "../src/index.js";

type Answer = Response | "unreachable";

/** A fake fetch that answers each call with the next of `answers` (the last one repeats), wrapped in the retries. */
function github(answers: readonly Answer[], clock = 0) {
  const calls: { url: string; method: string; body: unknown; aborted: boolean }[] = [];
  const waits: number[] = [];
  const notes: string[] = [];
  const fake: typeof fetch = async (input, init) => {
    const next = answers[Math.min(calls.length, answers.length - 1)]!;
    calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body, aborted: init?.signal?.aborted ?? false });
    if (next === "unreachable") throw new TypeError("fetch failed");
    return next.clone();
  };
  const fetchImpl = withGitHubRetries(fake, {
    sleep: async (ms) => {
      waits.push(ms);
    },
    random: () => 0.5,
    now: () => clock,
    onRetry: (note) => notes.push(note),
  });
  return { fetchImpl, calls, waits, notes };
}
const json = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

describe("withGitHubRetries", () => {
  it("retries four times, from 1 s doubling, never waiting more than a minute", () => {
    expect(GITHUB_RETRIES).toEqual({ maxRetries: 4, baseDelayMs: 1000, maxDelayMs: 60_000 });
  });

  it("reads again when GitHub fails or cannot be reached, with a note per retry", async () => {
    const world = github([json(502), "unreachable", json(200, { full_name: "o/r" })]);
    const read = await callGitHub(world.fetchImpl, { method: "GET", path: "/repos/o/r", token: "ghs_x", query: { per_page: "100" } });
    expect(read).toEqual({ ok: true, value: { status: 200, body: { full_name: "o/r" } } });
    expect(world.calls).toHaveLength(3);
    expect(world.waits).toEqual([750, 1500]);
    expect(world.notes).toEqual([
      "GitHub answered HTTP 502 to GET /repos/o/r: trying again in 0.75 s (retry 1 of 4)",
      "GitHub could not be reached for GET /repos/o/r: trying again in 1.5 s (retry 2 of 4)",
    ]);

    // Only GitHub's API: other addresses, such as the model proxy's admin server, are called once.
    const other = github([json(503), json(200)]);
    expect((await other.fetchImpl("http://127.0.0.1:8081/runs", { method: "GET" })).status).toBe(503);
    expect(other.calls).toHaveLength(1);
  });

  it.each(["PUT", "DELETE"] as const)("repeats a %s, which does the same however often it is sent", async (method) => {
    const world = github([json(503), json(200)]);
    expect((await callGitHub(world.fetchImpl, { method, path: "/repos/o/r/x", token: "t" })).ok).toBe(true);
    expect(world.calls.map((call) => call.method)).toEqual([method, method]);
  });

  it("never repeats a POST or PATCH that failed: GitHub may have done it already", async () => {
    for (const method of ["POST", "PATCH"] as const) {
      const failed = github([json(502), json(200)]);
      const sent = await callGitHub(failed.fetchImpl, { method, path: "/repos/o/r/pulls", token: "t", body: { title: "x" } });
      expect(sent.ok && sent.value.status).toBe(502);
      expect(failed.calls).toHaveLength(1);
      const unreachable = github(["unreachable", json(200)]);
      expect((await callGitHub(unreachable.fetchImpl, { method, path: "/repos/o/r/pulls", token: "t" })).ok).toBe(false);
      expect(unreachable.calls).toHaveLength(1);
    }
    // A GET still is, so the rule is about the method.
    const read = github([json(502), json(200)]);
    await callGitHub(read.fetchImpl, { method: "GET", path: "/repos/o/r", token: "t" });
    expect(read.calls).toHaveLength(2);
  });

  it("repeats any request GitHub refused for its rate limit, which it never started, the body unchanged", async () => {
    const world = github([json(429, {}, { "retry-after": "3" }), json(403, {}, { "retry-after": "5" }), json(201, { number: 7 })]);
    const sent = await callGitHub(world.fetchImpl, { method: "POST", path: "/repos/o/r/pulls", token: "t", body: { title: "x" } });
    expect(sent.ok && sent.value.status).toBe(201);
    expect(world.waits).toEqual([3000, 5000]);
    expect(world.calls.map((call) => call.body)).toEqual(['{"title":"x"}', '{"title":"x"}', '{"title":"x"}']);
  });

  it("waits until the rate limit resets, when that is within a minute", async () => {
    const limited = (reset: number) => json(403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) });
    const soon = github([limited(1_000_030), json(200)], 1_000_000_000);
    await callGitHub(soon.fetchImpl, { method: "GET", path: "/repos/o/r", token: "t" });
    expect(soon.waits).toEqual([31_000]);
    const later = github([limited(1_000_600), json(200)], 1_000_000_000);
    const read = await callGitHub(later.fetchImpl, { method: "GET", path: "/repos/o/r", token: "t" });
    expect(read.ok && read.value.status).toBe(403);
    expect(later.calls).toHaveLength(1);
  });

  it("gives GitHub's last answer after the last retry, and leaves other answers alone", async () => {
    const failing = github([json(500)]);
    const read = await callGitHub(failing.fetchImpl, { method: "GET", path: "/repos/o/r", token: "t" });
    expect(read.ok && read.value.status).toBe(500);
    expect(failing.waits).toEqual([750, 1500, 3000, 6000]);
    for (const status of [401, 403, 404, 409, 422]) {
      const world = github([json(status), json(200)]);
      await callGitHub(world.fetchImpl, { method: "GET", path: "/repos/o/r", token: "t" });
      expect([status, world.calls.length]).toEqual([status, 1]);
    }
  });

  it("gives every retry its own time limit, so an attempt that timed out does not end the next one", async () => {
    const world = github([json(504), json(200)]);
    const timedOut = AbortSignal.abort(new DOMException("The operation timed out.", "TimeoutError"));
    const answer = await world.fetchImpl("https://api.github.com/repos/o/r", { method: "GET", signal: timedOut });
    expect(answer.status).toBe(200);
    expect(world.calls.map((call) => call.aborted)).toEqual([true, false]);
  });

  it("never shows the one-time code of an App manifest in a retry note", async () => {
    const world = github([json(429, {}, { "retry-after": "1" }), json(201, { id: 1 })]);
    await world.fetchImpl("https://api.github.com/app-manifests/a1b2c3d4e5f6/conversions", { method: "POST" });
    expect(world.notes).toEqual(["GitHub answered HTTP 429 to POST /app-manifests/…/conversions: trying again in 1 s (retry 1 of 4)"]);
  });
});
