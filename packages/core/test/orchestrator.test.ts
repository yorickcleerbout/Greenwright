import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createStubAgents, openStore, runStep, runUntilIdle, type Store } from "../src/index.js";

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

  describe("runStep in the other working states", () => {
  it("blocks the run when the existing tests fail", async () => {
    const store = await storeWith({ type: "intake.actionable" });
    const { agents } = recordingAgents({ baseline: async () => ({ green: false, reason: "2 tests fail" }) });
    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toMatchObject({
      ok: true,
      value: { to: { kind: "blocked", reason: "2 tests fail" } },
    });
    store.close();
  });

  it("hashes the spec, and waits for approval when the gate is on", async () => {
    const store = await storeWith({ type: "intake.actionable" }, { type: "baseline.green" });
    expect(await runStep(store, SHOP_7, recordingAgents().agents, OPTIONS)).toMatchObject({
      ok: true,
      value: { to: { kind: "awaiting-spec-approval", specHash: SPEC_HASH } },
    });
    store.close();
  });

  it("goes straight to build when the gate is off", async () => {
    const store = await storeWith({ type: "intake.actionable" }, { type: "baseline.green" });
    expect(await runStep(store, SHOP_7, recordingAgents().agents, { ...OPTIONS, specApproval: false })).toMatchObject({
      ok: true,
      value: { to: { kind: "build", specHash: SPEC_HASH } },
    });
    store.close();
  });

  it("builds the approved spec, then reviews it", async () => {
    const store = await storeWith(
      { type: "intake.actionable" },
      { type: "baseline.green" },
      { type: "spec.ready", specHash: SPEC_HASH, needsApproval: false },
    );
    const { agents, ran } = recordingAgents({ review: async () => "changes-requested" });

    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toMatchObject({ ok: true, value: { to: { kind: "review", specHash: SPEC_HASH } } });
    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toMatchObject({ ok: true, value: { to: { kind: "build", specHash: SPEC_HASH } } });
    expect(ran).toEqual(["build", "review"]);
    store.close();
  });
});

describe("runStep when no agent should run", () => {
  it.each([
    ["waits for spec approval", [{ type: "intake.actionable" }, { type: "baseline.green" }, { type: "spec.ready", specHash: "a".repeat(64), needsApproval: true }]],
    ["waits for the reporter", [{ type: "intake.needs-info" }]],
    ["is cancelled", [{ type: "command.cancel" }]],
  ] as const)("runs no agent while the issue %s", async (_description, events) => {
    const store = await storeWith(...events);
    const { agents, ran } = recordingAgents();
    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toMatchObject({ ok: true, value: { kind: "idle" } });
    expect(ran).toEqual([]);
    store.close();
  });

  it("records a failed run when an agent throws, remembering where", async () => {
    const store = await storeWith({ type: "intake.actionable" });
    const { agents } = recordingAgents({
      baseline: async () => {
        throw new Error("the sandbox did not start");
      },
    });
    // .resolves: an agent's exception must become a result, never escape.
    await expect(runStep(store, SHOP_7, agents, OPTIONS)).resolves.toMatchObject({
      ok: true,
      value: { to: { kind: "failed", from: { kind: "baseline" }, reason: "the baseline agent failed: the sandbox did not start" } },
    });
    store.close();
  });

  it("does nothing, and runs no agent, while another process holds the issue", async () => {
    const store = await storeWith();
    store.acquire(SHOP_7, "other-host:2:ffff", 60_000);
    const { agents, ran } = recordingAgents();

    expect(await runStep(store, SHOP_7, agents, OPTIONS)).toMatchObject({ ok: false, error: expect.stringContaining("held by other-host") });
    expect(ran).toEqual([]);
    store.close();
  });
  });
});

describe("runUntilIdle", () => {
  it("walks a new issue to the spec approval gate, and stops there", async () => {
    const store = await storeWith();
    expect(await runUntilIdle(store, SHOP_7, recordingAgents().agents, OPTIONS)).toEqual({
      ok: true,
      value: {
        moves: [
          { from: { kind: "intake" }, to: { kind: "baseline" } },
          { from: { kind: "baseline" }, to: { kind: "spec-and-plan" } },
          { from: { kind: "spec-and-plan" }, to: { kind: "awaiting-spec-approval", specHash: SPEC_HASH } },
        ],
        state: { kind: "awaiting-spec-approval", specHash: SPEC_HASH },
      },
    });
    store.close();
  });

  it("stops a loop that never settles", async () => {
    const store = await storeWith({ type: "intake.actionable" }, { type: "baseline.green" }, { type: "spec.ready", specHash: SPEC_HASH, needsApproval: false });
    const { agents } = recordingAgents({ review: async () => "changes-requested" });
    expect(await runUntilIdle(store, SHOP_7, agents, OPTIONS)).toMatchObject({
      ok: false,
      error: expect.stringContaining("did not settle after 20 steps"),
    });
    store.close();
  });
});