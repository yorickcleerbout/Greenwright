import { describe, expect, it } from "vitest";
import type { AdminClient, Grant } from "@greenwright/proxy";
import { createProxyBroker } from "../src/run-broker.js";

const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);
const HOUR = 60 * 60_000;
const SHOP_7 = { repo: "acme/shop", number: 7 };
const BUDGET = { maxTokens: 9000, maxCostUsd: 38.5 };

/** The models the host config gives each agent; "planner" has the same one as "spec_writer". */
const MODELS: Record<string, string> = {
  intake: "claude-haiku-5-5",
  spec_writer: "claude-opus-5-5",
  planner: "claude-opus-5-5",
  builder: "claude-sonnet-5-5",
  reviewer: "claude-opus-5-5",
};

/** A fake admin server: records every call, answers as told. */
function fakeAdmin(options: { issue?: "refuse"; usage?: "fail"; revoke?: "fail" } = {}) {
  const calls: string[] = [];
  const grants: Grant[] = [];
  const admin: AdminClient = {
    issue: async (grant) => {
      calls.push(`issue ${grant.runId}`);
      grants.push(grant);
      return options.issue === "refuse" ? { ok: false, error: "the model proxy refused the grant (HTTP 400)" } : { ok: true, value: "gwr_test-only-token" };
    },
    usage: async (runId) => {
      calls.push(`usage ${runId}`);
      return options.usage === "fail"
        ? { ok: false, error: "the model proxy's admin server could not be reached" }
        : { ok: true, value: { tokens: 1500, costUsd: 0.002 } };
    },
    revoke: async (runId) => {
      calls.push(`revoke ${runId}`);
      return options.revoke === "fail" ? { ok: false, error: "the model proxy's admin server could not be reached" } : { ok: true, value: undefined };
    },
  };
  return { admin, calls, grants };
}

/** A broker over `admin`, with a fixed clock and run ids ending in 00000001, 00000002, … */
function brokerWith(
  admin: AdminClient,
  modelFor = (agent: string) => (agent in MODELS ? { ok: true as const, value: MODELS[agent] ?? "" } : { ok: false as const, error: "no model" }),
) {
  let next = 0;
  return createProxyBroker({
    admin,
    modelUrl: "http://10.89.0.7:8080",
    modelFor,
    runTimeoutMs: HOUR,
    now: () => NOW,
    randomId: () => (next += 1).toString(16).padStart(8, "0"),
  });
}

describe("createProxyBroker", () => {
  describe("begin", () => {
    it("issues a grant for the agent's model, the budget left, and the run's time limit", async () => {
      const { admin, grants } = fakeAdmin();

      expect(await brokerWith(admin).begin(SHOP_7, ["intake"], BUDGET)).toEqual({
        ok: true,
        value: { runId: "acme-shop-7-00000001", token: "gwr_test-only-token", modelUrl: "http://10.89.0.7:8080" },
      });
      expect(grants).toEqual([{ runId: "acme-shop-7-00000001", agent: "intake", models: ["claude-haiku-5-5"], budget: BUDGET, expiresAtMs: NOW + HOUR }]);
    });

    it("grants each model once, for a run of two agents, under a name the proxy accepts", async () => {
      const { admin, grants } = fakeAdmin();
      await brokerWith(admin).begin(SHOP_7, ["spec_writer", "planner"], BUDGET);
      expect(grants[0]).toMatchObject({ agent: "spec-writer-planner", models: ["claude-opus-5-5"] });
    });

    it("gives every run its own id", async () => {
      const { admin, grants } = fakeAdmin();
      const broker = brokerWith(admin);
      await broker.begin(SHOP_7, ["intake"], BUDGET);
      await broker.begin(SHOP_7, ["intake"], BUDGET);
      expect(grants.map((grant) => grant.runId)).toEqual(["acme-shop-7-00000001", "acme-shop-7-00000002"]);
    });

    it("makes a run id the proxy accepts from any repository name", async () => {
      const { admin, grants } = fakeAdmin();
      await brokerWith(admin).begin({ repo: `my_org/${"very.long_repository-name".repeat(4)}`, number: 123456 }, ["intake"], BUDGET);
      expect(grants).toHaveLength(1);
      expect(grants[0]?.runId).toMatch(/^[a-z0-9][a-z0-9-]{0,63}$/);
      expect(grants[0]?.runId).toMatch(/-123456-00000001$/);
    });

    it("opens no run when an agent has no model the repository allows", async () => {
      const { admin, calls } = fakeAdmin();
      const refusing = () => ({ ok: false as const, error: "acme/shop does not allow the provider anthropic" });

      expect(await brokerWith(admin, refusing).begin(SHOP_7, ["intake"], BUDGET)).toEqual({
        ok: false,
        error: "no model for the intake agent: acme/shop does not allow the provider anthropic",
      });
      expect(calls).toEqual([]);
    });

    it("reports a grant the proxy refuses", async () => {
      const { admin } = fakeAdmin({ issue: "refuse" });
      expect(await brokerWith(admin).begin(SHOP_7, ["intake"], BUDGET)).toEqual({ ok: false, error: "the model proxy refused the grant (HTTP 400)" });
    });
  });

  describe("end", () => {
    const ACCESS = { runId: "acme-shop-7-00000001", token: "gwr_test-only-token", modelUrl: "http://10.89.0.7:8080" };

    it("reads what the run used, then revokes its token", async () => {
      const { admin, calls } = fakeAdmin();
      expect(await brokerWith(admin).end(ACCESS)).toEqual({ ok: true, value: { tokens: 1500, costUsd: 0.002 } });
      expect(calls).toEqual(["usage acme-shop-7-00000001", "revoke acme-shop-7-00000001"]);
    });

    it("revokes the token even when the usage cannot be read", async () => {
      const { admin, calls } = fakeAdmin({ usage: "fail" });
      expect(await brokerWith(admin).end(ACCESS)).toMatchObject({ ok: false });
      expect(calls).toContain("revoke acme-shop-7-00000001");
    });

    it("fails when the token cannot be revoked, and says it expires on its own", async () => {
      const { admin } = fakeAdmin({ revoke: "fail" });
      expect(await brokerWith(admin).end(ACCESS)).toEqual({
        ok: false,
        error:
          "could not revoke the token of run acme-shop-7-00000001 (it expires at the end of the run's time limit): the model proxy's admin server could not be reached",
      });
    });
  });
});
