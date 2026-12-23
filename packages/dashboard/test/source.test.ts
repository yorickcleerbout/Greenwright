import { openStore, type IssueEvent, type Store } from "@greenwright/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RECENT, createDashboardSource, type Overview, type RepoView } from "../src/index.js";

const HASH = "3f9c2e1a7b4d".padEnd(64, "0");
const MINUTE = 60_000;
/** Noon on the 14th, by this machine's own clock: the month starts at its midnight, not UTC's. */
const START = new Date(2026, 11, 14, 12).getTime();
const TO_GATE: readonly IssueEvent[] = [{ type: "intake.actionable" }, { type: "baseline.green" }, { type: "spec.ready", specHash: HASH, needsApproval: true }];
const TO_PULL: readonly IssueEvent[] = [...TO_GATE, { type: "command.approve", specHash: HASH }, { type: "pr.opened" }, { type: "review.passed" }];

let time = START;
let store: Store;
beforeEach(async () => {
  time = START;
  const opened = await openStore(":memory:", () => time);
  if (!opened.ok) throw new Error(opened.error);
  store = opened.value;
});
afterEach(() => store.close());

/** Tracks an issue and moves it through `events`, a minute apart. */
function issue(repo: string, number: number, events: readonly IssueEvent[]): void {
  const key = { repo, number };
  store.track(key);
  for (const event of events) {
    time += MINUTE;
    expect(store.apply(key, event)).toMatchObject({ ok: true });
  }
}
const LISTED: readonly RepoView[] = [
  { name: "Acme/Shop", watching: true },
  { name: "acme/blog", watching: false, problem: "its config is not merged" },
];
const source = (repos: readonly RepoView[] = LISTED) =>
  createDashboardSource({ store, host: "build-box", repos: () => repos, agents: () => ({ working: 1, max: 2 }), now: () => time });
function overview(repos?: readonly RepoView[]): Overview {
  const read = source(repos).overview();
  expect(read).toMatchObject({ ok: true });
  return (read.ok ? read.value : undefined) as Overview;
}
const names = (issues: Overview["waiting"]) => issues.map(({ repo, number }) => `${repo}#${number}`);

describe("the dashboard's overview (ADR-0024)", () => {
  it("puts every issue where a person looks for it: waiting for someone, longest first; being worked on; stuck; or over, newest first", () => {
    issue("acme/shop", 1, TO_PULL);
    issue("acme/shop", 2, TO_GATE);
    issue("acme/shop", 3, [{ type: "intake.needs-info", questions: ["Which page?"] }]);
    issue("acme/shop", 4, [{ type: "intake.actionable" }]);
    issue("acme/shop", 5, []);
    issue("acme/shop", 6, [{ type: "intake.actionable" }, { type: "baseline.red", reason: "2 tests fail" }]);
    issue("acme/shop", 7, [{ type: "run.failed", reason: "budget exhausted" }]);
    issue("acme/shop", 8, [...TO_PULL, { type: "pr.merged" }]);
    // Taken off this machine's list: nothing can be done about #9 here, but #10 did happen.
    issue("acme/old", 9, TO_GATE);
    issue("acme/old", 10, [{ type: "command.cancel" }]);
    store.acquire({ repo: "acme/shop", number: 4 }, "build-box:1:abcd", MINUTE);

    const shown = overview();
    // Repositories as the host config spells them; the store keeps them in lower case.
    expect(names(shown.waiting)).toEqual(["Acme/Shop#1", "Acme/Shop#2", "Acme/Shop#3"]);
    expect(shown.running.map(({ number, working }) => ({ number, working }))).toEqual([
      { number: 4, working: true },
      { number: 5, working: false },
    ]);
    expect(names(shown.stuck)).toEqual(["Acme/Shop#6", "Acme/Shop#7"]);
    expect(names(shown.recent)).toEqual(["acme/old#10", "Acme/Shop#8"]);
    expect(shown).toMatchObject({ host: "build-box", nowMs: time, repos: LISTED, agents: { working: 1, max: 2 } });
  });

  it("asks how a pull request stands under the repository's own name, and only for one this machine serves", async () => {
    const value = { pull: 31, headSha: "a".repeat(40), base: "main", commits: 6, files: 4, additions: 120, deletions: 8, checks: [], method: "merge" } as const;
    const asked: string[] = [];
    const merge = async (repo: string, number: number) => (asked.push(`${repo}#${number}`), { ok: true as const, value });
    const base = { store, host: "build-box", repos: () => LISTED, agents: () => ({ working: 0, max: 2 }) };
    const given = createDashboardSource({ ...base, merge });
    expect(await given.merge("acme/shop", 7)).toEqual({ ok: true, value });
    expect(asked).toEqual(["Acme/Shop#7"]);
    expect(await given.merge("acme/other", 7)).toEqual({ ok: false, error: "acme/other is not in this machine's host config" });
    expect(await createDashboardSource(base).merge("acme/shop", 7)).toEqual({ ok: true, value: undefined });
  });

  it("gives the agents it is told of, and none otherwise", () => {
    const definitions = [{ name: "intake", description: "Decides", instructions: "You are the intake step.", maxTokens: 1024 }];
    const base = { store, host: "build-box", repos: () => LISTED, agents: () => ({ working: 0, max: 2 }) };
    expect(createDashboardSource({ ...base, definitions: () => definitions }).agents()).toEqual({ ok: true, value: definitions });
    expect(createDashboardSource(base).agents()).toEqual({ ok: true, value: [] });
  });

  it("lists the labelled issues that no run was started for, in the order they will be picked up", () => {
    const ready = [
      { repo: "acme/blog", number: 3, title: "Tags" },
      { repo: "Acme/Shop", number: 9, title: "Wish list" },
    ];
    const given = createDashboardSource({ store, host: "build-box", repos: () => LISTED, agents: () => ({ working: 0, max: 2 }), ready: () => ready });
    expect(given.overview()).toMatchObject({ ok: true, value: { ready } });
    expect(overview().ready).toEqual([]);
  });

  it("gives what is known of an issue, and leaves out what is not", () => {
    issue("acme/shop", 7, TO_GATE);
    store.setDetails({ repo: "acme/shop", number: 7 }, { title: "Discount <codes>", pull: 31 });
    store.addUsage({ repo: "acme/shop", number: 7 }, { tokens: 1_200, costUsd: 0.25 });
    expect(overview().waiting).toEqual([
      {
        repo: "Acme/Shop",
        number: 7,
        title: "Discount <codes>",
        state: { kind: "awaiting-spec-approval", specHash: HASH },
        sinceMs: START + 3 * MINUTE,
        working: false,
        pull: 31,
        pickedUpAtMs: START,
        usage: { tokens: 1_200, costUsd: 0.25 },
      },
    ]);
  });

  it("lists the newest finished runs only, but every stuck one, however old: each needs a person", () => {
    issue("acme/shop", 999, [{ type: "run.failed", reason: "budget exhausted" }]);
    for (let number = 1; number <= RECENT + 3; number += 1) issue("acme/shop", number, [{ type: "command.cancel" }]);
    const { recent, stuck } = overview();
    expect(names(stuck)).toEqual(["Acme/Shop#999"]);
    expect(recent).toHaveLength(RECENT);
    expect(recent[0]?.number).toBe(RECENT + 3);
  });

  it("adds up this month's spend, and takes the median time to merge of the runs whose start is known", () => {
    const shop7 = { repo: "acme/shop", number: 7 };
    time = new Date(2026, 10, 30, 23, 59).getTime();
    store.track(shop7);
    store.addUsage(shop7, { tokens: 500, costUsd: 5 });
    time = START;
    expect(overview().totals).toEqual({ month: { sinceMs: new Date(2026, 11, 1).getTime(), tokens: 0, costUsd: 0 }, merged: 0 });
    store.addUsage(shop7, { tokens: 20, costUsd: 0.5 });

    // Merged after 7, 10 and 30 minutes, then one more after 20: the median of an even count is halfway.
    const merged = (number: number, minutes: number) => {
      issue("acme/shop", number, TO_PULL);
      time += (minutes - TO_PULL.length) * MINUTE;
      store.apply({ repo: "acme/shop", number }, { type: "pr.merged" });
    };
    merged(11, 30);
    merged(12, 7);
    merged(13, 10);
    expect(overview().totals).toMatchObject({ month: { tokens: 20, costUsd: 0.5 }, merged: 3, medianTimeToMergeMs: 10 * MINUTE });
    merged(14, 20);
    // Restored: when it was picked up is not known, so it does not count.
    store.restore(
      { repo: "acme/shop", number: 15 },
      { state: { kind: "merged" }, commentCursor: { afterId: 0, since: "2026-12-14T20:15:00.000Z" }, usage: { tokens: 0, costUsd: 0 } },
    );
    expect(overview().totals).toMatchObject({ merged: 4, medianTimeToMergeMs: 15 * MINUTE });
  });
});

describe("what the runs say, on the dashboard", () => {
  const part = (last: number) => ({ last, lines: [{ seq: last, atMs: START, stage: "build" as const, kind: "note" as const, text: "at work" }] });
  const given = (output?: Parameters<typeof createDashboardSource>[0]["output"]) =>
    createDashboardSource({
      store,
      host: "build-box",
      repos: () => LISTED,
      agents: () => ({ working: 1, max: 2 }),
      now: () => time,
      ...(output === undefined ? {} : { output }),
    });

  it("is the last line of an issue whose agents work, and every line of any issue that is tracked", () => {
    issue("acme/shop", 4, [{ type: "intake.actionable" }]);
    issue("acme/shop", 5, []);
    issue("acme/shop", 6, TO_GATE);
    store.acquire({ repo: "acme/shop", number: 4 }, "build-box:1:abcd", MINUTE);
    const shown = given({ read: (repo, number, after) => part(after + number), latest: (repo, number) => `${repo}#${number}` });
    const everything = shown.overview();
    const { running, waiting } = (everything.ok ? everything.value : {}) as Overview;
    expect([...running, ...waiting].map(({ number, latest }) => ({ number, latest }))).toEqual([
      { number: 4, latest: "acme/shop#4" },
      // Its turn has not come: what it said before is no news.
      { number: 5, latest: undefined },
      { number: 6, latest: undefined },
    ]);
    expect(shown.output("Acme/Shop", 6, 10)).toEqual({ ok: true, value: part(16) });
    expect(shown.output("acme/shop", 99, 0)).toEqual({ ok: true, value: undefined });
  });

  it("is nothing when it is not kept", () => {
    issue("acme/shop", 6, TO_GATE);
    expect(given().output("acme/shop", 6, 0)).toEqual({ ok: true, value: { lines: [], last: 0 } });
  });
});

describe("a spec on the dashboard", () => {
  it("is asked with the repository as it is listed here; one that is not is refused", async () => {
    const value = { specHash: HASH, spec: "# A", plan: "# Plan" };
    const asked: unknown[] = [];
    const given = createDashboardSource({
      store,
      host: "build-box",
      repos: () => LISTED,
      agents: () => ({ working: 1, max: 2 }),
      spec: async (...what) => (asked.push(what), { ok: true, value }),
    });
    expect(await given.spec("acme/shop", 7)).toEqual({ ok: true, value });
    expect(asked).toEqual([["Acme/Shop", 7]]);
    expect(await given.spec("acme/other", 7)).toEqual({ ok: false, error: "acme/other is not in this machine's host config" });
  });
});

describe("an action on the dashboard", () => {
  it("goes to who can carry it out, with the repository as it is listed here; one that is not is refused", () => {
    const asked: unknown[] = [];
    const given = createDashboardSource({
      store,
      host: "build-box",
      repos: () => LISTED,
      agents: () => ({ working: 1, max: 2 }),
      act: (...what) => (asked.push(what), { ok: true, value: { kind: "cancelled" } }),
    });
    expect(given.act("acme/shop", 7, { kind: "cancel" })).toEqual({ ok: true, value: { kind: "cancelled" } });
    expect(asked).toEqual([["Acme/Shop", 7, { kind: "cancel" }]]);
    expect(given.act("acme/other", 7, { kind: "cancel" })).toEqual({ ok: false, error: "acme/other is not in this machine's host config" });
    expect(asked).toHaveLength(1);
  });
});

describe("one issue on the dashboard", () => {
  it("is what the overview says of it, with its history; an issue never tracked is not there", () => {
    issue("acme/shop", 7, [{ type: "intake.actionable" }]);
    expect(source().issue("acme/shop", 7)).toEqual({
      ok: true,
      value: {
        ...overview().running[0],
        history: [
          { to: "intake", atMs: START, source: "greenwright" },
          { from: "intake", to: "baseline", atMs: START + MINUTE, source: "greenwright" },
        ],
      },
    });
    expect(source().issue("acme/shop", 8)).toEqual({ ok: true, value: undefined });
  });

  it("passes on what is wrong with the store", () => {
    const broken: Store = { ...store, list: () => ({ ok: false, error: "the store failed: disk I/O error" }), get: () => ({ ok: false, error: "damaged" }) };
    const source = createDashboardSource({ store: broken, host: "build-box", repos: () => LISTED, agents: () => ({ working: 0, max: 2 }) });
    expect(source.overview()).toEqual({ ok: false, error: "the store failed: disk I/O error" });
    expect(source.issue("acme/shop", 7)).toEqual({ ok: false, error: "damaged" });
  });
});
