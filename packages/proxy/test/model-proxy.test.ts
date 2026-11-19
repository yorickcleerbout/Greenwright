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
});