import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createAdminServer, createRunTokens, type Usage } from "../src/index.js";

const SECRET = "test-only-admin-secret-0123456789abcdef";
const START = Date.UTC(2026, 10, 19, 12, 0, 0);
const GRANT = {
  runId: "run-7f3a9c",
  agent: "builder",
  models: ["claude-sonnet-test"],
  budget: { maxTokens: 100_000, maxCostUsd: 5 },
  expiresAtMs: START + 60 * 60_000,
};

const started: Server[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** An admin server with its own run tokens, and a function to call it as Greenwright does. */
async function adminWith(secret = SECRET, usage: Record<string, Usage> = {}) {
  const tokens = createRunTokens(() => START);
  const server = createAdminServer({ tokens, usage: (runId) => usage[runId] ?? { tokens: 0, costUsd: 0 }, secret, now: () => START });
  started.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const call = async (method: string, path: string, body?: unknown, auth = `Bearer ${SECRET}`) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { authorization: auth, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? undefined : (JSON.parse(text) as Record<string, unknown>) };
  };
  return { tokens, call };
}

describe("createAdminServer", () => {
  it("issues a run token for a grant", async () => {
    const admin = await adminWith();
    const issued = await admin.call("POST", "/grants", GRANT);
    expect(issued.status).toBe(201);
    expect(admin.tokens.check(String(issued.body?.token))).toEqual(GRANT);
  });

  it("reports what a run has used", async () => {
    const admin = await adminWith(SECRET, { "run-7f3a9c": { tokens: 1200, costUsd: 0.01 } });
    expect(await admin.call("GET", "/runs/run-7f3a9c/usage")).toEqual({ status: 200, body: { tokens: 1200, costUsd: 0.01 } });
  });

  it("ends a run's tokens", async () => {
    const admin = await adminWith();
    const issued = await admin.call("POST", "/grants", GRANT);
    expect((await admin.call("DELETE", "/runs/run-7f3a9c")).status).toBe(204);
    expect(admin.tokens.check(String(issued.body?.token))).toBeUndefined();
  });

  it.each([
    ["no secret", ""],
    ["a wrong secret", "Bearer not-the-secret-at-all-0123456789abcdef"],
    ["the secret without Bearer", SECRET],
  ])("refuses a request with %s", async (_description, auth) => {
    const admin = await adminWith();
    expect((await admin.call("POST", "/grants", GRANT, auth)).status).toBe(401);
  });

  it("refuses everything when its own secret is too short", async () => {
    const admin = await adminWith("short");
    expect((await admin.call("POST", "/grants", GRANT, "Bearer short")).status).toBe(401);
  });

  it.each([
    ["a run id with odd characters", { ...GRANT, runId: "../etc" }],
    ["no models", { ...GRANT, models: [] }],
    ["a budget of no money", { ...GRANT, budget: { maxTokens: 100, maxCostUsd: 0 } }],
    ["a budget of NaN tokens", { ...GRANT, budget: { maxTokens: Number.NaN, maxCostUsd: 1 } }],
    ["an expiry in the past", { ...GRANT, expiresAtMs: START - 1 }],
  ])("refuses a grant with %s", async (_description, grant) => {
    const admin = await adminWith();
    expect((await admin.call("POST", "/grants", grant)).status).toBe(400);
  });
});
