import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createAdminClient, createAdminServer, createRunTokens } from "../src/index.js";

const SECRET = "test-only-admin-secret-0123456789abcdef";
const GRANT = {
  runId: "run-1",
  agent: "builder",
  models: ["claude-sonnet-test"],
  budget: { maxTokens: 1000, maxCostUsd: 1 },
  expiresAtMs: Date.now() + 60_000,
};

const started: Server[] = [];
afterEach(async () => {
  await Promise.all(started.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** A real admin server on a free local port, and its URL. */
async function adminServer() {
  const tokens = createRunTokens();
  const server = createAdminServer({ tokens, usage: () => ({ tokens: 42, costUsd: 0.001 }), secret: SECRET });
  started.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { tokens, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe("createAdminClient", () => {
  it("issues a token, reads usage, and ends a run, against the real admin server", async () => {
    const server = await adminServer();
    const client = createAdminClient(server.url, SECRET);

    const issued = await client.issue(GRANT);
    expect(issued.ok && server.tokens.check(issued.value)).toEqual(GRANT);
    expect(await client.usage("run-1")).toEqual({ ok: true, value: { tokens: 42, costUsd: 0.001 } });
    expect(await client.revoke("run-1")).toEqual({ ok: true, value: undefined });
    expect(issued.ok && server.tokens.check(issued.value)).toBeUndefined();
  });

  it("reports a wrong secret, without showing either secret", async () => {
    const server = await adminServer();
    const result = await createAdminClient(server.url, "wrong-secret-0123456789abcdef0123456789").issue(GRANT);
    expect(result).toEqual({ ok: false, error: "the model proxy refused the grant (HTTP 401)" });
  });

  it("reports an admin server that cannot be reached", async () => {
    const client = createAdminClient("http://127.0.0.1:9", SECRET, async () => {
      throw new Error(`ECONNREFUSED (${SECRET})`);
    });
    expect(await client.usage("run-1")).toEqual({ ok: false, error: "the model proxy's admin server could not be reached" });
  });
});
