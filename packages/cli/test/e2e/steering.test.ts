// Steering a run from the dashboard (ADR-0024): what a person clicks there
// reaches the run through the watcher, and shows on GitHub.
import { createHash } from "node:crypto";
import type { IssueState } from "@greenwright/core";
import type { RunProcess } from "@greenwright/sandbox";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LIST_AGE_MS, type StepAction } from "../../src/repo-watcher.js";
import { answers } from "./fake-machine.js";
import { PLAN, SPEC, goodRun } from "./scripts.js";
import { replay, type Replay } from "./replay.js";

const closing: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closing.splice(0).reverse()) await close();
});

/** acme/shop with #7, watched; polled by the test itself. */
async function start(script = goodRun(), wrap: (run: RunProcess) => RunProcess = (run) => run) {
  const run: Replay = await replay(script);
  closing.push(() => run.cleanUp());
  const { watcher, close } = await run.open(wrap(run.machine.run));
  closing.push(close);
  const act = (action: StepAction, number = 7) => watcher.act(number, action, "build-box");
  return { run, watcher, act };
}
/** The whole hash of the spec that waits, as the page has it. */
const hashOf = async (run: Replay): Promise<string> => {
  const { issue } = await run.stored();
  const state: IssueState | undefined = issue?.state;
  return state !== undefined && "specHash" in state ? state.specHash : "";
};

describe("what GitHub shows while the agents work", () => {
  it("is where the run is now, at every step: its label and its status comment, not only once the agents are done", async () => {
    const seen: string[] = [];
    let other = false;
    let meanwhile = "";
    const { run, watcher, act } = await start(goodRun(), (machine) => async (command, args, options) => {
      const agent = /--name greenwright-(intake|spec-writer|builder|reviewer)-/.exec(args.join(" "))?.[1];
      const now = `${agent}: ${run.github
        .labelsOf(7)
        .filter((name) => name !== "wright")
        .join(" ")}, ${/^### Greenwright: (.*)$/m.exec(run.status() ?? "")?.[1]}`;
      if (agent !== undefined && !other && seen.at(-1) !== now) seen.push(now);
      if (agent === undefined || !other) return machine(command, args, options);
      // The other issue's agent is at work for as long as it takes to see the approval on GitHub.
      act({ kind: "approve", specHash: await hashOf(run) });
      await expect.poll(() => run.github.labelsOf(7), { timeout: 3_000 }).toEqual(["wright", "wright:build"]);
      meanwhile = run.status() ?? "";
      return { ok: false, error: "no containers today" };
    });
    await watcher.poll();
    expect(seen).toEqual(["intake: wright:intake, Picked up", "spec-writer: wright:spec, Writing the spec"]);

    run.github.openIssue({ number: 8, title: "Other", body: "", author: "dana", labelledBy: "tara" });
    other = true;
    await watcher.poll();
    expect(meanwhile).toContain("Waiting for its turn");
    expect(meanwhile).toContain("Last action: approved from the dashboard on build-box.");

    other = false;
    await watcher.poll();
    expect(seen.slice(2)).toEqual(["builder: wright:build, Building", "reviewer: wright:review, Reviewing"]);
    expect(run.github.labelsOf(7)).toEqual(["wright", "wright:awaiting-approval"]);
  });
});

describe("the issues that wait to be picked up", () => {
  it("are those labelled and not begun, also when labelled while an agent works, but not one whose label counts for nothing", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const seen: unknown[] = [];
    const { run, watcher } = await start(goodRun(), (machine) => async (command, args, options) => {
      if (args.join(" ").includes("--name greenwright-intake-") && seen.length === 0) {
        seen.push(watcher.ready());
        run.github.openIssue({ number: 9, title: "Wish list", body: "", author: "dana", labelledBy: "tara" });
        // Read a moment ago: not again for each look at the page.
        seen.push(watcher.ready());
        now += LIST_AGE_MS;
        watcher.ready();
        await expect.poll(() => watcher.ready().length, { timeout: 3_000 }).toBe(2);
        seen.push(watcher.ready());
      }
      return machine(command, args, options);
    });
    expect(watcher.ready()).toEqual([]);
    run.github.openIssue({ number: 8, title: "Refunds", body: "", author: "dana", labelledBy: "tara" });
    await watcher.poll();
    const refunds = { number: 8, title: "Refunds" };
    expect(seen).toEqual([[refunds], [refunds], [refunds, { number: 9, title: "Wish list" }]]);

    // Only someone who may start runs can queue an issue.
    run.github.openIssue({ number: 10, title: "Mine first", body: "", author: "eve", labelledBy: "eve" });
    await watcher.poll();
    expect(watcher.ready()).toEqual([]);
  });

  it("show within seconds while nothing is at work and someone looks, and are picked up then, not at the next poll", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const { run, watcher } = await start();
    await watcher.poll();
    /** Waits as start does between two polls; whether something ended that. */
    const between = () => {
      const wait = { over: false };
      const sleep = (_ms: number, signal: AbortSignal) => new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      void watcher.pause(sleep, 60_000, new AbortController().signal).then(() => (wait.over = true));
      return wait;
    };
    const wait = between();
    const asked = run.github.lists.asked;
    for (let look = 0; look < 3; look += 1) {
      now += LIST_AGE_MS;
      watcher.ready();
      await expect.poll(() => run.github.lists.asked, { timeout: 3_000 }).toBe(asked + look + 1);
    }
    // Nothing new: nothing to do, and nothing spent of the rate limit.
    expect(run.github.lists.unchanged).toBe(3);
    expect(wait.over).toBe(false);

    for (const [number, title] of [
      [8, "Refunds"],
      [9, "Wish list"],
    ] as const) {
      run.github.openIssue({ number, title, body: "", author: "dana", labelledBy: "tara" });
    }
    now += LIST_AGE_MS;
    watcher.ready();
    await expect.poll(() => watcher.ready().map(({ number }) => number), { timeout: 3_000 }).toEqual([8, 9]);
    await expect.poll(() => wait.over, { timeout: 3_000 }).toBe(true);

    // Looked at, and not begun: it does not make one poll after another.
    run.github.openIssue({ number: 10, title: "Mine first", body: "", author: "eve", labelledBy: "eve" });
    await watcher.poll();
    const next = between();
    now += LIST_AGE_MS;
    watcher.ready();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(next.over).toBe(false);
  });
});

describe("merging from the dashboard (ADR-0025)", () => {
  /** #7 with its pull request #31 ready, and its newest commit. */
  async function ready() {
    const { run, watcher, act } = await start();
    await watcher.poll();
    act({ kind: "approve", specHash: await hashOf(run) });
    await watcher.poll();
    const head = run.github.refs.get("greenwright/issue-7") ?? "";
    return { run, watcher, act, head, merge: (headSha = head, number = 7) => watcher.merge(number, headSha, "build-box") };
  }

  it("shows how the pull request stands, merges the commit it showed, and ends the run, on GitHub too", async () => {
    const { run, watcher, head, merge } = await ready();
    const view = {
      pull: 31,
      headSha: head,
      base: "main",
      commits: 5,
      files: 3,
      checks: [
        { name: "greenwright / tdd", state: "passed" },
        { name: "greenwright / review: correctness", state: "passed" },
        { name: "greenwright / review: tests", state: "passed" },
      ],
      method: "merge",
    };
    const shown = await watcher.readMerge(7);
    expect(shown).toMatchObject({ ok: true, value: view });
    expect(shown.ok && shown.value).not.toHaveProperty("problem");

    expect(await merge()).toEqual({ ok: true, value: { kind: "merged" } });
    expect(run.github.pulls[0]).toMatchObject({ state: "closed", merged_by: "greenwright-test[bot] (merge)" });
    expect(run.printed).toContain("  #7: pull request #31 merged from the dashboard [merged]");
    // Without waiting for a poll, though the merge closed the issue.
    await expect.poll(() => run.status(), { timeout: 3_000 }).toMatch(/^### Greenwright: Merged/);
    expect(run.status()).toContain("Last action: merged from the dashboard on build-box.");
    await expect.poll(() => run.github.labelsOf(7), { timeout: 3_000 }).toEqual(["wright"]);
    expect((await run.stored()).history.at(-1)).toMatchObject({ from: "awaiting-pr-approval", to: "merged", source: "dashboard" });
    expect(await watcher.readMerge(7)).toEqual({ ok: true, value: undefined });
    expect(run.github.unknown).toEqual([]);
    // Greenwright made the branch, and cleans it up.
    expect(run.github.refs.has("greenwright/issue-7")).toBe(false);
    expect(run.printed).toContain("    #7: branch greenwright/issue-7 deleted");
    // Over: nothing merges it again.
    expect(await merge()).toEqual({ ok: false, error: "no pull request waits to be merged any more" });
  });

  it("leaves the branch when someone pushed to it after the merge, and says so: the run is over all the same", async () => {
    const { run, merge } = await ready();
    run.github.merging.after = () => void run.github.refs.set("greenwright/issue-7", run.github.base);
    expect(await merge()).toEqual({ ok: true, value: { kind: "merged" } });
    await expect.poll(() => run.status(), { timeout: 3_000 }).toMatch(/^### Greenwright: Merged/);
    expect(run.printed).toContain("! #7: its branch was not deleted: someone pushed to greenwright/issue-7 after it was merged, so it was left there");
    expect(run.github.refs.has("greenwright/issue-7")).toBe(true);
  });

  it("merges in a private repository on a free plan too, where GitHub has no rules to ask for", async () => {
    const { run, watcher, merge } = await ready();
    run.github.merging.noRules = "Upgrade to GitHub Pro or make this repository public to enable this feature.";
    expect(await watcher.readMerge(7)).toMatchObject({ ok: true, value: { pull: 31, method: "merge" } });
    expect(await merge()).toEqual({ ok: true, value: { kind: "merged" } });
  });

  it("does not merge a commit that was pushed after the page showed it", async () => {
    const { run, head, merge } = await ready();
    expect(await merge("c".repeat(40))).toEqual({ ok: false, error: "the pull request has changed since this page showed it: look at it again first" });
    // Pushed at the very last moment: GitHub refuses it.
    run.github.merging.meanwhile = () => void run.github.refs.set("greenwright/issue-7", run.github.base);
    expect(await merge(head)).toEqual({ ok: false, error: "the pull request has changed since this page showed it: look at it again first" });
    expect(run.github.pulls[0]?.state).toBe("open");
    expect((await run.stored()).issue?.state.kind).toBe("awaiting-pr-approval");
  });

  it("looks again at everything that is asked of it right before, and passes on why GitHub refuses", async () => {
    const { run, watcher, head, merge } = await ready();
    run.github.checkRuns.push({ id: 1, name: "build", head_sha: head, conclusion: "failure", title: "", annotations: [] });
    expect(await watcher.readMerge(7)).toMatchObject({ ok: true, value: { problem: "this check failed: build" } });
    expect(await merge()).toEqual({ ok: false, error: "it cannot be merged from here now: this check failed: build" });
    run.github.checkRuns.pop();
    run.github.merging.refuses = "Changes must be made through a merge queue";
    expect(await merge()).toEqual({ ok: false, error: "GitHub refused to merge it (HTTP 405: Changes must be made through a merge queue)" });
    expect(run.github.pulls[0]?.state).toBe("open");
    expect(run.printed.join("\n")).not.toContain("merged from the dashboard");
  });

  it("merges once when asked twice, and refuses where there is nothing to merge or Greenwright no longer works on it", async () => {
    const { run, watcher, act, merge } = await ready();
    const [first, second] = await Promise.all([merge(), merge()]);
    expect(first).toEqual({ ok: true, value: { kind: "merged" } });
    expect(second).toEqual({ ok: false, error: "it is being merged already" });
    expect(await merge(undefined, 99)).toEqual({ ok: false, error: "Greenwright does not know this issue" });

    const other = await ready();
    other.run.github.closePull(31);
    expect(await other.merge()).toEqual({ ok: false, error: "the issue has no open pull request any more" });
    other.run.github.closeIssue(7);
    await other.watcher.poll();
    expect(await other.merge()).toMatchObject({ ok: false, error: expect.stringContaining("the issue is closed") });
    void [run, watcher, act];
  });

  it("keeps a run that was merged as merged when a person cancels it meanwhile", async () => {
    const { run, act, merge } = await ready();
    const cancelled: unknown[] = [];
    run.github.merging.meanwhile = () => void cancelled.push(act({ kind: "cancel" }));
    expect(await merge()).toEqual({ ok: true, value: { kind: "merged" } });
    expect(cancelled).toEqual([{ ok: false, error: "its pull request is being merged: wait for that first" }]);
  });
});

describe("Ctrl+C while an agent works", () => {
  it("stops the agent, starts no other, and leaves the run where it is, so that the next start goes on from there", async () => {
    const run = await replay({ ...goodRun(), "spec-writer": [answers(SPEC), answers(SPEC)] });
    closing.push(() => run.cleanUp());
    run.github.openIssue({ number: 8, title: "Other", body: "", author: "dana", labelledBy: "tara" });
    const stop = new AbortController();
    const sandboxes: string[] = [];
    const first = await run.open(async (command, args, options) => {
      const agent = /--name greenwright-([a-z-]+?)-[0-9a-f]/.exec(args.join(" "))?.[1];
      if (agent !== undefined) sandboxes.push(agent);
      if (agent !== "planner") return run.machine.run(command, args, options);
      stop.abort();
      return options.signal?.aborted === true ? { ok: false, error: "stopped" } : run.machine.run(command, args, options);
    }, stop.signal);
    await first.watcher.poll();
    await first.close();
    expect(sandboxes.at(-1)).toBe("planner");
    expect((await run.stored()).issue).toMatchObject({ state: { kind: "spec-and-plan" } });
    expect((await run.stored()).issue?.lease).toBeUndefined();
    expect(run.printed).toContain("    #7: stopped in spec-and-plan; the next start goes on from there");
    expect(run.printed.join("\n")).not.toMatch(/#8|failed/);

    const second = await run.open();
    closing.push(second.close);
    await second.watcher.poll();
    expect((await run.stored()).issue).toMatchObject({ state: { kind: "awaiting-spec-approval" } });
  });
});

describe("the spec on the dashboard", () => {
  it("is the one the run waits on, or is built from, proved by its hash, and read from GitHub once", async () => {
    const { run, watcher, act } = await start();
    expect(await watcher.readSpec(7)).toEqual({ ok: true, value: undefined });
    await watcher.poll();
    const specHash = await hashOf(run);
    const read = await watcher.readSpec(7);
    expect(read).toMatchObject({ ok: true, value: { specHash, spec: expect.stringMatching(/^# Discount codes\n/), plan: expect.stringMatching(/^# Plan\n/) } });
    const { spec, plan } = (read.ok ? read.value : undefined) ?? { spec: "", plan: "" };
    expect(
      createHash("sha256")
        .update(spec + plan)
        .digest("hex"),
    ).toBe(specHash);
    // Changed on GitHub since: what was read stands, since the hash still names it.
    const comment = run.github.issues.get(7)?.comments.find(({ body }) => body.includes("#### SPEC.md"));
    if (comment !== undefined) comment.body = comment.body.replace("Customers cannot", "Customers can");
    expect(await watcher.readSpec(7)).toEqual(read);
    act({ kind: "approve", specHash });
    expect(await watcher.readSpec(7)).toEqual(read);
    act({ kind: "cancel" });
    expect(await watcher.readSpec(7)).toEqual({ ok: true, value: undefined });
  });

  it("is refused when the comment on GitHub is not the spec that waits, or is gone", async () => {
    const { run, watcher } = await start();
    await watcher.poll();
    const issue = run.github.issues.get(7);
    const comment = issue?.comments.find(({ body }) => body.includes("#### SPEC.md"));
    if (comment !== undefined) comment.body = comment.body.replace("Customers cannot", "Customers can");
    const refused = { ok: false, error: "the spec comment on GitHub was changed by hand, so it is not the spec that waits: ask for changes to get a new one" };
    expect(await watcher.readSpec(7)).toEqual(refused);
    if (comment !== undefined) comment.body = "gone";
    issue?.comments.splice(0, issue.comments.length);
    expect(await watcher.readSpec(7)).toEqual({ ok: false, error: "the spec comment is not on the issue any more: ask for changes to get a new one" });
  });
});

describe("an action from the dashboard", () => {
  it("approves the spec the page showed: the next poll is due at once and builds it, and the status says who let it through", async () => {
    const { run, watcher, act } = await start();
    await watcher.poll();
    const specHash = await hashOf(run);
    expect(specHash).toMatch(/^[0-9a-f]{64}$/);

    // The loop waits a minute for its next poll; an action ends that wait.
    let waited: "until its time" | "less" | undefined;
    const pause = watcher.pause(
      (_ms, signal) =>
        new Promise((resolve) => {
          const timer = setTimeout(() => ((waited = "until its time"), resolve()), 2_000);
          signal.addEventListener("abort", () => (clearTimeout(timer), (waited = "less"), resolve()));
        }),
      60_000,
      new AbortController().signal,
    );
    const result = act({ kind: "approve", specHash });
    await pause;
    expect({ result, waited }).toEqual({ result: { ok: true, value: { kind: "build", specHash } }, waited: "less" });

    // Nothing changed on GitHub, and still the poll looks at the issue.
    expect(await watcher.poll()).toBeUndefined();
    expect(run.printed).toContain("  #7: approved from the dashboard [build]");
    expect(run.printed).toContain("    #7: build → review → awaiting-pr-approval");
    expect(run.status()).toContain("Last action: approved from the dashboard on build-box.");
    expect((await run.stored()).history.find((change) => change.to === "build")).toMatchObject({ source: "dashboard" });
    expect(run.github.unknown).toEqual([]);
  });

  it("is carried out while the poll that found the issue still works on another one, the first poll too", async () => {
    const results: unknown[] = [];
    let intakes = 0;
    let specHash = "";
    const { run, watcher, act } = await start(goodRun(), (machine) => async (command, args, options) => {
      if (!args.join(" ").includes("--name greenwright-intake-")) return machine(command, args, options);
      intakes += 1;
      if (intakes === 1) return machine(command, args, options);
      // The agent of the poll's other issue is at work: #7 waits already, or the issue is new to the list itself.
      if (intakes === 2) {
        specHash = await hashOf(run);
        results.push(act({ kind: "approve", specHash }));
      } else {
        results.push(act({ kind: "approve", specHash }, 9));
      }
      return { ok: false, error: "no answer in this test" };
    });
    run.github.openIssue({ number: 8, title: "Other", body: "", author: "dana", labelledBy: "tara" });
    await watcher.poll();
    expect(results).toEqual([{ ok: true, value: { kind: "build", specHash } }]);
    await watcher.poll();
    expect(run.printed).toContain("    #7: build → review → awaiting-pr-approval");

    run.github.openIssue({ number: 9, title: "Third", body: "", author: "dana", labelledBy: "tara" });
    await watcher.poll();
    // Not "closed, or without its label": it is on the list this poll works through.
    expect(results[1]).toEqual({ ok: false, error: "no spec waits for approval any more" });
  });

  it("asks for changes in the notes' own words, which the spec writer gets and the status shows as plain text", async () => {
    const script = { ...goodRun(), "spec-writer": [answers(SPEC), answers(SPEC)], planner: [answers(PLAN), answers(PLAN)] };
    const { run, watcher, act } = await start(script);
    await watcher.poll();
    const specHash = await hashOf(run);
    expect(act({ kind: "revise", specHash, notes: "  \n " })).toEqual({ ok: false, error: "write what should change" });
    expect(act({ kind: "revise", specHash, notes: "x".repeat(4_001) })).toEqual({ ok: false, error: "the notes are longer than 4,000 characters" });
    expect(act({ kind: "revise", specHash, notes: "Also cover SAVE20.\nAsk @octocat." })).toMatchObject({ ok: true, value: { kind: "spec-and-plan" } });
    await watcher.poll();
    expect(JSON.stringify(run.machine.asked.filter(({ agent }) => agent === "spec-writer")[1]?.data)).toContain("Also cover SAVE20.\\nAsk @octocat.");
    expect(run.status()).toContain("Last action: changes asked for from the dashboard on build-box: “Also cover SAVE20. Ask @\u200Boctocat.”.");
  });

  it("is refused when the spec is not the one the page showed, or the run is not where it was, and nothing moves", async () => {
    const { run, watcher, act } = await start();
    expect(act({ kind: "approve", specHash: "a".repeat(64) })).toEqual({ ok: false, error: "Greenwright does not know this issue" });
    await watcher.poll();
    const specHash = await hashOf(run);
    const changed = { ok: false, error: "the spec has changed since this page showed it: read it again first" };
    expect(act({ kind: "approve", specHash: "a".repeat(64) })).toEqual(changed);
    // Not a part of it either: the page has the whole hash.
    expect(act({ kind: "approve", specHash: specHash.slice(0, 12) })).toEqual(changed);
    expect(act({ kind: "revise", specHash: "a".repeat(64), notes: "More" })).toEqual(changed);
    expect(act({ kind: "retry" })).toEqual({ ok: false, error: "there is nothing to retry" });
    expect((await run.stored()).issue?.state.kind).toBe("awaiting-spec-approval");
    expect(act({ kind: "approve", specHash })).toMatchObject({ ok: true });
    // Clicked twice, or in two tabs: carried out once.
    expect(act({ kind: "approve", specHash })).toEqual({ ok: false, error: "no spec waits for approval any more" });
  });

  it("cancels a run at once while its agent works: the sandbox is stopped, and GitHub gets the end of the run and nothing else", async () => {
    let working = () => {};
    const started = new Promise<void>((resolve) => (working = resolve));
    const { run, watcher, act } = await start(goodRun(), (machine) => async (command, args, options) => {
      if (!args.join(" ").includes("--name greenwright-planner-")) return machine(command, args, options);
      // The planner works until it is stopped.
      const stopped = new Promise<void>((resolve) => options.signal?.addEventListener("abort", () => resolve()));
      working();
      await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 2_000))]);
      return options.signal?.aborted === true ? { ok: false, error: "stopped" } : machine(command, args, options);
    });
    const poll = watcher.poll();
    await started;
    expect(act({ kind: "cancel" })).toEqual({ ok: true, value: { kind: "cancelled" } });
    await poll;
    expect(run.status()).toMatch(/^### Greenwright: Cancelled/);
    expect(run.status()).toContain("Last action: cancelled from the dashboard on build-box.");
    expect(run.github.labelsOf(7)).toEqual(["wright", "wright:cancelled"]);
    expect(run.printed.filter((line) => line.startsWith("✗"))).toEqual([]);
    expect(run.output.join("\n")).not.toContain("spec comment written");
    expect(act({ kind: "cancel" })).toEqual({ ok: false, error: "the run is over already" });
  });

  it("only cancels a run whose issue is closed or has lost its label, and still says so there: nothing else would be worked on", async () => {
    const { run, watcher, act } = await start();
    await watcher.poll();
    const specHash = await hashOf(run);
    run.github.closeIssue(7);
    // The list as GitHub gives it once something else happened there.
    run.github.openIssue({ number: 8, title: "Other", body: "", author: "dana", labelledBy: "tara" });
    await watcher.poll();
    expect(act({ kind: "approve", specHash })).toEqual({
      ok: false,
      error: "the issue is closed, or has no wright label any more, so Greenwright does not work on it: open it, or add the label, first",
    });
    expect(act({ kind: "cancel" })).toMatchObject({ ok: true });
    await watcher.poll();
    expect(run.status()).toMatch(/^### Greenwright: Cancelled/);
  });
});
