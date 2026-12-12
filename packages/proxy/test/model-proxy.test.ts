import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createModelProxy, createRunTokens, type Grant, type ModelDecision, type ModelProxy } from "../src/index.js";

const KEY = "sk-ant-test-only-not-a-real-key";
const PRICES = { "claude-sonnet-test": { inputPerMillion: 3, outputPerMillion: 15, cacheWritePerMillion: 3.75, cacheReadPerMillion: 0.3 } };
const GRANT: Grant = {
  runId: "run-7f3a9c",
  agent: "builder",
  models: ["claude-sonnet-test"],
  budget: { maxTokens: 100_000, maxCostUsd: 1 },
  expiresAtMs: Number.MAX_SAFE_INTEGER,
};
const REQUEST = { model: "claude-sonnet-test", max_tokens: 1024, messages: [{ role: "user", content: "Hello" }] };
const ANSWER = { id: "msg_1", type: "message", content: [{ type: "text", text: "Hi" }], usage: { input_tokens: 10_000, output_tokens: 2000 } };

/** Proxies started by a test, closed after it. */
const started: ModelProxy[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((proxy) => new Promise((resolve) => proxy.server.close(resolve))));
});

/**
 * A model proxy in front of a fake provider that answers `answer` with
 * `status`, and records what reached it. Returns a function to send requests
 * to the proxy as a sandbox would.
 */
async function proxyWith(answer: unknown = ANSWER, status = 200) {
  const tokens = createRunTokens();
  const token = tokens.issue(GRANT);
  const reachedProvider: { url: string; headers: Headers; body: string }[] = [];
  const decisions: ModelDecision[] = [];
  const proxy = createModelProxy({
    tokens,
    prices: PRICES,
    anthropicKey: KEY,
    upstream: "https://provider.test",
    fetch: async (input, init) => {
      reachedProvider.push({ url: String(input), headers: new Headers(init?.headers), body: Buffer.from(init?.body as Buffer).toString("utf8") });
      return new Response(JSON.stringify(answer), { status });
    },
    log: (decision) => decisions.push(decision),
  });
  started.push(proxy);
  await new Promise<void>((resolve) => proxy.server.listen(0, "127.0.0.1", resolve));
  const port = (proxy.server.address() as AddressInfo).port;

  const send = async (body: unknown = REQUEST, headers: Record<string, string> = {}, path = "/v1/messages") => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": token, "anthropic-version": "2023-06-01", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return { proxy, token, send, reachedProvider, decisions };
}

describe("createModelProxy", () => {
  it("forwards a request with the real key instead of the run token, and returns the answer", async () => {
    const world = await proxyWith();
    expect(await world.send(REQUEST, { "anthropic-beta": "something-new" })).toEqual({ status: 200, body: ANSWER });

    const [forwarded] = world.reachedProvider;
    expect(forwarded?.url).toBe("https://provider.test/v1/messages");
    expect(forwarded?.headers.get("x-api-key")).toBe(KEY);
    expect(forwarded?.headers.get("anthropic-version")).toBe("2023-06-01");
    expect(forwarded?.headers.get("anthropic-beta")).toBeNull();
    expect(JSON.parse(forwarded?.body ?? "{}")).toEqual(REQUEST);
    expect(JSON.stringify(world.reachedProvider)).not.toContain(world.token);
  });

  it("counts what each answer cost against the run", async () => {
    const world = await proxyWith();
    await world.send();
    await world.send();
    expect(world.proxy.usage("run-7f3a9c")).toEqual({ tokens: 24_000, costUsd: 2 * ((10_000 * 3 + 2000 * 15) / 1_000_000) });
  });

  it("logs its decisions without the key, the token or the message", async () => {
    const world = await proxyWith();
    await world.send();
    expect(world.decisions).toEqual([
      { status: 200, reason: "answered by the provider", runId: "run-7f3a9c", agent: "builder", model: "claude-sonnet-test", tokens: 12_000, costUsd: 0.06 },
    ]);
    const logged = JSON.stringify(world.decisions);
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain(world.token);
    expect(logged).not.toContain("Hello");
  });
  
  describe("refuses, without reaching the provider", () => {
    it.each([
      ["a request without a run token", { "x-api-key": "" }, REQUEST, 401],
      ["a request with the real key instead of a run token", { "x-api-key": KEY }, REQUEST, 401],
      ["a model the run may not use", {}, { ...REQUEST, model: "claude-opus-test" }, 403],
      ["streaming, which cannot be counted until it ends", {}, { ...REQUEST, stream: true }, 400],
      ["a request that is not a Messages API request", {}, { prompt: "Hello" }, 400],
      ["a body that is not JSON", {}, "not json", 400],
      ["an answer that could exceed the tokens left", {}, { ...REQUEST, max_tokens: 200_000 }, 429],
    ])("%s", async (_description, headers, body, status) => {
      const world = await proxyWith();
      expect((await world.send(body, headers)).status).toBe(status);
      expect(world.reachedProvider).toEqual([]);
    });

    it("any other path of the provider's API", async () => {
      const world = await proxyWith();
      expect((await world.send(REQUEST, {}, "/v1/files")).status).toBe(404);
      expect(world.reachedProvider).toEqual([]);
    });

    it("a request larger than the limit", async () => {
      const world = await proxyWith();
      expect((await world.send({ ...REQUEST, messages: [{ role: "user", content: "x".repeat(2 * 1024 * 1024) }] })).status).toBe(413);
      expect(world.reachedProvider).toEqual([]);
    });

    it("a run whose money is spent, after the answers that spent it", async () => {
      const world = await proxyWith({ ...ANSWER, usage: { input_tokens: 100_000, output_tokens: 60_000 } });
      expect((await world.send()).status).toBe(200);
      const refused = await world.send({ ...REQUEST, max_tokens: 1 });
      expect(refused.status).toBe(429);
      expect(refused.body).toMatchObject({ type: "error", error: { type: "greenwright_proxy", message: expect.stringContaining("budget") } });
      expect(world.reachedProvider).toHaveLength(1);
    });
  });

  it("answers 502, without the key, when the provider cannot be reached", async () => {
    const tokens = createRunTokens();
    const token = tokens.issue(GRANT);
    const proxy = createModelProxy({
      tokens,
      prices: PRICES,
      anthropicKey: KEY,
      fetch: async () => {
        throw new Error(`connect ECONNREFUSED (key ${KEY})`);
      },
      sleep: async () => {},
    });
    started.push(proxy);
    await new Promise<void>((resolve) => proxy.server.listen(0, "127.0.0.1", resolve));
    const response = await fetch(`http://127.0.0.1:${(proxy.server.address() as AddressInfo).port}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": token, "content-type": "application/json" },
      body: JSON.stringify(REQUEST),
    });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(KEY);
  });

  describe("retries", () => {
    /** A proxy in front of a provider that answers each request with the next of `answers` (the last one repeats). */
    async function proxyRetrying(answers: readonly (Response | "unreachable")[]) {
      const tokens = createRunTokens();
      const token = tokens.issue(GRANT);
      const waits: number[] = [];
      const decisions: ModelDecision[] = [];
      let attempts = 0;
      let clock = 0;
      const proxy = createModelProxy({
        tokens,
        prices: PRICES,
        anthropicKey: KEY,
        upstream: "https://provider.test",
        fetch: async () => {
          const next = answers[Math.min(attempts, answers.length - 1)]!;
          attempts += 1;
          if (next === "unreachable") throw new Error("connect ECONNRESET");
          return next.clone();
        },
        log: (decision) => decisions.push(decision),
        sleep: async (ms) => {
          waits.push(ms);
          clock += ms;
        },
        random: () => 0.5,
        now: () => clock,
      });
      started.push(proxy);
      await new Promise<void>((resolve) => proxy.server.listen(0, "127.0.0.1", resolve));
      const response = await fetch(`http://127.0.0.1:${(proxy.server.address() as AddressInfo).port}/v1/messages`, {
        method: "POST",
        headers: { "x-api-key": token, "content-type": "application/json" },
        body: JSON.stringify(REQUEST),
      });
      return { status: response.status, body: await response.text(), attempts: () => attempts, waits, decisions, proxy };
    }
    const busy = () => new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 529 });
    const ok = () => new Response(JSON.stringify(ANSWER), { status: 200 });

    it("tries a busy provider again after a back-off, answers the run with the answer, and counts only that answer", async () => {
      const run = await proxyRetrying([busy(), busy(), ok()]);
      expect(run.status).toBe(200);
      expect(JSON.parse(run.body)).toEqual(ANSWER);
      expect(run.attempts()).toBe(3);
      expect(run.waits).toEqual([1500, 3000]);
      expect(run.proxy.usage(GRANT.runId).tokens).toBe(12_000);
      expect(run.decisions.map((decision) => decision.reason)).toEqual([
        "the provider answered HTTP 529: trying again in 1.5 s (retry 1 of 4)",
        "the provider answered HTTP 529: trying again in 3 s (retry 2 of 4)",
        "answered by the provider",
      ]);
    });

    it("tries again when the provider could not be reached", async () => {
      const run = await proxyRetrying(["unreachable", ok()]);
      expect(run.status).toBe(200);
      expect(run.decisions[0]?.reason).toBe("the provider could not be reached: trying again in 1.5 s (retry 1 of 4)");
    });

    it("waits as long as the provider's retry-after asks", async () => {
      const limited = new Response("{}", { status: 429, headers: { "retry-after": "12" } });
      const run = await proxyRetrying([limited, ok()]);
      expect(run.status).toBe(200);
      expect(run.waits).toEqual([12_000]);
    });

    it("passes the provider's last answer on after the last retry, and never retries a wrong request", async () => {
      const run = await proxyRetrying([busy()]);
      expect(run.status).toBe(529);
      expect(run.attempts()).toBe(5);
      expect(run.waits).toEqual([1500, 3000, 6000, 12_000]);
      expect(run.body).toContain("Overloaded");

      // A request the provider refused as wrong is never tried again.
      const wrong = await proxyRetrying([new Response("{}", { status: 400 })]);
      expect([wrong.status, wrong.attempts(), wrong.waits]).toEqual([400, 1, []]);
    });

    it("answers 502 when the provider stays unreachable", async () => {
      const run = await proxyRetrying(["unreachable"]);
      expect(run.status).toBe(502);
      expect(run.attempts()).toBe(5);
    });
  });
});
