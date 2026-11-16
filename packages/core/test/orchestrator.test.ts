import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createStubAgents, openStore, runStep, type Store } from "../src/index.js";

const SHOP_7 = { repo: "acme/shop", number: 7 };
const OPTIONS = { holder: "test-host:1:abcd", specApproval: true };
const SPEC = "Placeholder spec for acme/shop#7: no AI agent has written a real one yet.";
const SPEC_HASH = createHash("sha256").update(SPEC).digest("hex");

/** A fresh in-memory store with issue #7 tracked (in intake) and, optionally, moved on by `events`. */
async function storeWith(...events: Parameters<Store["apply"]>[1][]): Promise<Store> {
  const opened = await openStore(":memory:");
  if (!opened.ok) throw new Error(opened.error);
  opened.value.track(SHOP_7);
  for (const event of events) {
    const applied = opened.value.apply(SHOP_7, event);
    if (!applied.ok) throw new Error(applied.error);
  }
  return opened.value;
}

/** Agents that record which of them ran. */
function recordingAgents(overrides: Parameters<typeof createStubAgents>[0] = {}) {
  const ran: string[] = [];
  const stub = createStubAgents(overrides);
  const agents = {
    intake: (issue: Parameters<typeof stub.intake>[0]) => (ran.push("intake"), stub.intake(issue)),
    baseline: (issue: Parameters<typeof stub.baseline>[0]) => (ran.push("baseline"), stub.baseline(issue)),
    specAndPlan: (issue: Parameters<typeof stub.specAndPlan>[0]) => (ran.push("specAndPlan"), stub.specAndPlan(issue)),
    build: (issue: Parameters<typeof stub.build>[0], hash: string) => (ran.push("build"), stub.build(issue, hash)),
    review: (issue: Parameters<typeof stub.review>[0], hash: string) => (ran.push("review"), stub.review(issue, hash)),
  };
  return { agents, ran };
}

describe("runStep", () => {
  it("lets the intake agent decide, and records its verdict", async () => {
    const store = await storeWith();
    const { agents, ran } = recordingAgents();

    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toEqual({
      ok: true,
      value: { kind: "moved", from: { kind: "intake" }, to: { kind: "baseline" } },
    });
    expect(ran).toEqual(["intake"]);
    store.close();
  });

  it.each([
    ["needs-info", { kind: "needs-info" }],
    ["declined", { kind: "declined" }],
  ] as const)("follows an intake verdict of %s", async (verdict, next) => {
    const store = await storeWith();
    const { agents } = recordingAgents({ intake: async () => verdict });
    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toMatchObject({ ok: true, value: { to: next } });
    store.close();
  });

  it("gives the lease back after the step, so the issue is free again", async () => {
    const store = await storeWith();
    await runStep(store, SHOP_7, recordingAgents().agents, OPTIONS);
    expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { state: { kind: "baseline" } } });
    const after = store.get(SHOP_7);
    expect(after.ok && after.value?.lease).toBeUndefined();
    store.close();
  });
});