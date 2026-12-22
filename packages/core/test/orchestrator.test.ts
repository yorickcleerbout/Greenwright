import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createStubAgents, openStore, runStep, runUntilIdle, type IssueState, type RunBroker, type RunBudget, type Store, type Usage } from "../src/index.js";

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

  it("keeps the issue's lease while an agent works longer than the lease, renewing it, and stops renewing after", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const store = await storeWith();
      let finish = () => {};
      const working = new Promise<void>((resolve) => (finish = resolve));
      const { agents } = recordingAgents({
        intake: async () => {
          await working;
          return "actionable";
        },
      });
      const step = runStep(store, SHOP_7, agents, OPTIONS);

      // Two and a half lease lengths later, the issue is still this process's.
      await vi.advanceTimersByTimeAsync(25 * 60_000);
      const held = store.get(SHOP_7);
      const lease = held.ok ? held.value?.lease : undefined;
      expect(lease?.holder).toBe(OPTIONS.holder);
      expect((lease?.expiresAtMs ?? 0) > Date.now()).toBe(true);

      finish();
      expect(await step).toMatchObject({ ok: true, value: { kind: "moved" } });
      expect(vi.getTimerCount()).toBe(0);
      store.close();
    } finally {
      vi.useRealTimers();
    }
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

    it.each([
      ["a test framework to bootstrap", { text: "SPEC.md and PLAN.md", forceApproval: true }, "awaiting-spec-approval"],
      ["nothing that needs a maintainer", { text: "SPEC.md and PLAN.md", forceApproval: false }, "build"],
    ] as const)(
      "hashes the text a real spec agent returns, and waits for approval when it says so even with the gate off: %s",
      async (_description, result, next) => {
        const store = await storeWith({ type: "intake.actionable" }, { type: "baseline.green" });
        const { agents } = recordingAgents({ specAndPlan: async () => result });
        expect(await runStep(store, SHOP_7, agents, { ...OPTIONS, specApproval: false })).toMatchObject({
          ok: true,
          value: { to: { kind: next, specHash: createHash("sha256").update("SPEC.md and PLAN.md").digest("hex") } },
        });
        store.close();
      },
    );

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

  describe("runStep with what intake tells the author", () => {
    it.each([
      [
        { verdict: "needs-info" as const, questions: ["Which page?"] },
        { kind: "needs-info", questions: ["Which page?"] },
      ],
      [
        { verdict: "declined" as const, reason: "A support question." },
        { kind: "declined", reason: "A support question." },
      ],
      [{ verdict: "actionable" as const }, { kind: "baseline" }],
    ])("remembers it with the issue: %o", async (result, state) => {
      const store = await storeWith();
      const { agents } = recordingAgents({ intake: async () => result });

      await runStep(store, SHOP_7, agents, OPTIONS);
      expect(store.get(SHOP_7)).toMatchObject({ ok: true, value: { state } });
      store.close();
    });
  });

  describe("runStep when no agent should run", () => {
    it.each([
      [
        "waits for spec approval",
        [{ type: "intake.actionable" }, { type: "baseline.green" }, { type: "spec.ready", specHash: "a".repeat(64), needsApproval: true }],
      ],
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

describe("a run cancelled while its agent works (ADR-0024)", () => {
  it("stops the agent, stays cancelled whatever the agent answers, goes no further, and still counts what it used", async () => {
    for (const answer of ["finishes", "throws"]) {
      const store = await storeWith();
      const stop = new AbortController();
      let told: boolean | undefined;
      const { agents, ran } = recordingAgents({
        intake: async (issue) => {
          store.apply(SHOP_7, { type: "command.cancel" }, { source: "dashboard" });
          stop.abort();
          told = issue.signal?.aborted;
          if (answer === "throws") throw new Error("stopped");
          return "actionable";
        },
      });
      const broker: RunBroker = {
        begin: async () => ({ ok: true, value: { runId: "r", token: "t", modelUrl: "http://proxy" } }),
        end: async () => ({ ok: true, value: { tokens: 700, costUsd: 0.5 } }),
      };
      const runs = { broker, limits: { maxTokens: 1_000_000, maxCostUsd: 10 } };
      expect(await runUntilIdle(store, SHOP_7, agents, { ...OPTIONS, signal: stop.signal, runs })).toEqual({
        ok: true,
        value: { moves: [], state: { kind: "cancelled" } },
      });
      expect({ ran, told }).toEqual({ ran: ["intake"], told: true });
      const kept = store.get(SHOP_7);
      expect(kept).toMatchObject({ ok: true, value: { state: { kind: "cancelled" }, usage: { tokens: 700, costUsd: 0.5 } } });
      expect(kept.ok ? kept.value?.lease : "none").toBeUndefined();
      expect(store.history(SHOP_7)).toMatchObject({ ok: true, value: [{ to: "intake" }, { from: "intake", to: "cancelled", source: "dashboard" }] });
      store.close();
    }
  });
});

describe("who follows a run", () => {
  it("is told each state before its agent works in it, once, and holds nothing up by failing", async () => {
    const store = await storeWith();
    const order: string[] = [];
    const { agents } = recordingAgents({
      intake: async () => (order.push("intake works"), "actionable"),
      baseline: async () => {
        const held = store.get(SHOP_7);
        order.push(`baseline works, held by ${held.ok ? held.value?.lease?.holder : held.error}`);
        return { green: true };
      },
    });
    const onWorking = async (state: IssueState) => {
      order.push(state.kind);
      // As writing the status does: the agent has the issue all the same.
      store.acquire(SHOP_7, OPTIONS.holder, 60_000);
      store.release(SHOP_7, OPTIONS.holder);
      throw new Error("GitHub does not answer");
    };
    expect(await runUntilIdle(store, SHOP_7, agents, { ...OPTIONS, onWorking })).toMatchObject({
      ok: true,
      value: { state: { kind: "awaiting-spec-approval" } },
    });
    // Not told of the gate: no agent works there.
    expect(order).toEqual(["intake", "intake works", "baseline", `baseline works, held by ${OPTIONS.holder}`, "spec-and-plan"]);
    store.close();
  });
});

describe("a run whose process stops while its agent works", () => {
  it("stays where it was, for the next start to go on: a stopped agent is no failure, and no other agent starts", async () => {
    for (const [answer, state, ran] of [
      // Stopped halfway: that step is done again.
      ["throws", "intake", ["intake"]],
      // Its answer was there just in time: that counts, and it ends there.
      ["finishes", "baseline", ["intake"]],
    ] as const) {
      const store = await storeWith();
      const stop = new AbortController();
      const recorded = recordingAgents({
        intake: async () => {
          stop.abort();
          if (answer === "throws") throw new Error("stopped");
          return "actionable";
        },
      });
      const broker: RunBroker = {
        begin: async () => ({ ok: true, value: { runId: "r", token: "t", modelUrl: "http://proxy" } }),
        end: async () => ({ ok: true, value: { tokens: 700, costUsd: 0.5 } }),
      };
      const runs = { broker, limits: { maxTokens: 1_000_000, maxCostUsd: 10 } };
      const outcome = await runUntilIdle(store, SHOP_7, recorded.agents, { ...OPTIONS, signal: stop.signal, runs });
      expect({ outcome, ran: recorded.ran }).toMatchObject({ outcome: { ok: true, value: { state: { kind: state } } }, ran });
      const kept = store.get(SHOP_7);
      expect(kept).toMatchObject({ ok: true, value: { state: { kind: state }, usage: { tokens: 700, costUsd: 0.5 } } });
      expect(kept.ok ? kept.value?.lease : "none").toBeUndefined();
      store.close();
    }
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

describe("runStep with the model proxy (Section 8.4)", () => {
  const LIMITS = { maxTokens: 10_000, maxCostUsd: 40 };

  /** A fake broker: opens runs run-1, run-2, …, reports `usage` when one ends, and records what it was asked. */
  function fakeBroker(options: { usage?: Usage; begin?: "refuse"; end?: "fail" } = {}) {
    const calls: string[] = [];
    const budgets: RunBudget[] = [];
    let opened = 0;
    const broker: RunBroker = {
      begin: async (_issue, agents, budget) => {
        calls.push(`begin ${agents.join(",")}`);
        budgets.push(budget);
        if (options.begin === "refuse") return { ok: false, error: "the admin server did not answer" };
        opened += 1;
        return { ok: true, value: { runId: `run-${opened}`, token: "gwr_test-only-token", modelUrl: "http://10.89.0.7:8080" } };
      },
      end: async (access) => {
        calls.push(`end ${access.runId}`);
        return options.end === "fail"
          ? { ok: false, error: "the admin server did not answer" }
          : { ok: true, value: options.usage ?? { tokens: 1500, costUsd: 0.002 } };
      },
    };
    return { broker, calls, budgets };
  }

  /** What the stored issue looks like after a step. */
  const storedOf = (store: Store) => {
    const stored = store.get(SHOP_7);
    return stored.ok ? stored.value : undefined;
  };

  it("gives the intake agent its own run token, and revokes it when the agent is done", async () => {
    const store = await storeWith();
    const { broker, calls } = fakeBroker();
    const seen: unknown[] = [];
    const { agents } = recordingAgents({ intake: async (issue) => (seen.push(issue.run), "actionable") });

    expect(await runStep(store, SHOP_7, agents, { ...OPTIONS, runs: { broker, limits: LIMITS } })).toMatchObject({ ok: true, value: { kind: "moved" } });
    expect(seen).toEqual([{ runId: "run-1", token: "gwr_test-only-token", modelUrl: "http://10.89.0.7:8080" }]);
    expect(calls).toEqual(["begin intake", "end run-1"]);
    store.close();
  });

  it("adds what the run used to the issue's total", async () => {
    const store = await storeWith();
    const { broker } = fakeBroker({ usage: { tokens: 1500, costUsd: 0.002 } });

    await runStep(store, SHOP_7, recordingAgents().agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(storedOf(store)?.usage).toEqual({ tokens: 1500, costUsd: 0.002 });
    store.close();
  });

  it("opens the spec and plan run for the models of both the spec writer and the planner", async () => {
    const store = await storeWith({ type: "intake.actionable" }, { type: "baseline.green" });
    const { broker, calls } = fakeBroker();

    await runStep(store, SHOP_7, recordingAgents().agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(calls).toEqual(["begin spec_writer,planner", "end run-1"]);
    store.close();
  });

  it("gives the spec writer a maintainer's revise notes, with the spec they revise", async () => {
    const store = await storeWith(
      { type: "intake.actionable" },
      { type: "baseline.green" },
      { type: "spec.ready", specHash: SPEC_HASH, needsApproval: true },
      { type: "command.revise", notes: "Split AC2 in two." },
    );
    const seen: unknown[] = [];
    const { agents } = recordingAgents({ specAndPlan: async (issue) => (seen.push(issue.revision), "A revised spec.") });

    await runStep(store, SHOP_7, agents, OPTIONS);
    expect(seen).toEqual([{ notes: "Split AC2 in two.", specHash: SPEC_HASH }]);
    store.close();
  });

  it("runs the baseline without model access: it runs the tests, not a model", async () => {
    const store = await storeWith({ type: "intake.actionable" });
    const { broker, calls } = fakeBroker();
    const seen: unknown[] = [];
    const { agents } = recordingAgents({ baseline: async (issue) => (seen.push(issue.run), { green: true }) });

    await runStep(store, SHOP_7, agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(calls).toEqual([]);
    expect(seen).toEqual([undefined]);
    store.close();
  });

  it("limits each run to what is left of the issue's budget", async () => {
    const store = await storeWith();
    store.addUsage(SHOP_7, { tokens: 1000, costUsd: 1.5 });
    const { broker, budgets } = fakeBroker();

    await runStep(store, SHOP_7, recordingAgents().agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(budgets).toEqual([{ maxTokens: 9000, maxCostUsd: 38.5 }]);
    store.close();
  });

  it.each([
    ["its tokens", { tokens: 10_000, costUsd: 1 }],
    ["its money", { tokens: 10, costUsd: 40 }],
  ])("fails the run, without opening it, once the issue has spent %s", async (_description, used) => {
    const store = await storeWith();
    store.addUsage(SHOP_7, used);
    const { broker, calls } = fakeBroker();
    const { agents, ran } = recordingAgents();

    await runStep(store, SHOP_7, agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(storedOf(store)?.state).toMatchObject({ kind: "failed", reason: expect.stringContaining("budget") });
    expect(calls).toEqual([]);
    expect(ran).toEqual([]);
    store.close();
  });

  it("revokes the token and counts the usage even when the agent fails", async () => {
    const store = await storeWith();
    const { broker, calls } = fakeBroker({ usage: { tokens: 700, costUsd: 0.001 } });
    const { agents } = recordingAgents({
      intake: async () => {
        throw new Error("the model answered nonsense");
      },
    });

    await runStep(store, SHOP_7, agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(calls).toEqual(["begin intake", "end run-1"]);
    expect(storedOf(store)).toMatchObject({ state: { kind: "failed" }, usage: { tokens: 700, costUsd: 0.001 } });
    store.close();
  });

  it("fails the run, without starting the agent, when no run can be opened", async () => {
    const store = await storeWith();
    const { broker } = fakeBroker({ begin: "refuse" });
    const { agents, ran } = recordingAgents();

    await runStep(store, SHOP_7, agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(storedOf(store)?.state).toMatchObject({ kind: "failed", reason: expect.stringContaining("could not open a run") });
    expect(ran).toEqual([]);
    store.close();
  });

  it("fails the run when it cannot be closed, since what it used is unknown", async () => {
    const store = await storeWith();
    const { broker } = fakeBroker({ end: "fail" });

    await runStep(store, SHOP_7, recordingAgents().agents, { ...OPTIONS, runs: { broker, limits: LIMITS } });
    expect(storedOf(store)?.state).toMatchObject({ kind: "failed", reason: expect.stringContaining("could not close the run") });
    store.close();
  });
});
