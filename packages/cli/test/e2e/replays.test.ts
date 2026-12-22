// End-to-end replays: `greenwright watch` takes an issue from its label to a
// reviewed pull request against a fake GitHub that keeps real state, with
// every agent's model answers scripted, including the ways real models and
// real runs went wrong. Each replay names the run it comes from. A failure
// here means a whole run would fail, not just a function.
import { afterEach, describe, expect, it } from "vitest";
import { answers, builds } from "./fake-machine.js";
import { GREEN_1, GREEN_2, PASS, PLAN, RED_1, RED_2, REFACTORED_2, goodRun, steps } from "./scripts.js";
import { ISSUE_7, replay, type Replay } from "./replay.js";

let current: Replay | undefined;
afterEach(async () => {
  await current?.cleanUp();
  current = undefined;
});

/** A replay, cleaned up after the test. */
async function start(...args: Parameters<typeof replay>): Promise<Replay> {
  current = await replay(...args);
  return current;
}

describe("an issue, from its label to a reviewed pull request", () => {
  it("goes the same way when a maintainer approves with the wright:approve label instead of the command (ADR-0023)", async () => {
    const run = await start(goodRun());
    run.github.labelBefore(2, 7, "wright:approve", "wanda");

    expect(await run.watch(1)).toBe(0);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for spec approval/);
    expect(await run.watch(1)).toBe(0);
    expect(run.printed).toContain("  #7: wright:approve from wanda carried out [build]");
    expect(run.printed).toContain("    #7: build → review → awaiting-pr-approval");
    expect(run.github.labelsOf(7)).toEqual(["wright", "wright:awaiting-approval"]);
    expect(run.github.unknown).toEqual([]);
  });

  it("goes through intake, the baseline, spec and plan, approval, the build and review, as GitHub would see it", async () => {
    const run = await start(goodRun());
    run.github.commentBefore(2, 7, "wanda", () => `/wright approve ${run.shownHash()}`);

    // Poll 1: picked up, and walked to the spec approval gate.
    expect(await run.watch(1)).toBe(0);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for spec approval/);
    expect(run.shownHash()).toMatch(/^[0-9a-f]{12}$/);

    // Poll 2: a maintainer approves; the build and the review follow.
    expect(await run.watch(1)).toBe(0);
    expect(run.printed).toContain("    #7: build → review → awaiting-pr-approval");
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);
    // The issue's state shows as its label too, beside the trigger label (ADR-0023).
    expect(run.github.labelsOf(7)).toEqual(["wright", "wright:awaiting-approval"]);
    expect(run.github.repoLabels.size).toBe(16);

    // The branch: each cycle red, green and, where the builder improved something, refactor.
    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green", "cycle2.red", "cycle2.green", "cycle2.refactor"]);
    expect(run.github.filesAt("greenwright/issue-7")?.get("src/cart.js")).toBe(REFACTORED_2.content);
    // The pull request, its checks on the head, and the combined review.
    const [pull] = run.github.pulls;
    expect(pull).toMatchObject({ head: "greenwright/issue-7", base: "main", title: "Discount codes" });
    expect(pull?.body).toContain("Closes #7.");
    const head = run.github.refs.get("greenwright/issue-7");
    expect(run.github.checkRuns.filter((check) => check.head_sha === head).map((check) => [check.name, check.conclusion])).toEqual([
      ["greenwright / tdd", "success"],
      ["greenwright / review: correctness", "success"],
      ["greenwright / review: tests", "success"],
    ]);

    // Nothing Greenwright did was refused, and it called nothing this GitHub does not know.
    expect(run.github.refused).toEqual([]);
    expect(run.github.unknown).toEqual([]);
    expect(run.machine.unscripted).toEqual([]);
  });
});

describe("what each stage says while it works (ADR-0024)", () => {
  it("is Greenwright's progress, the agents' steps, and what the install and the tests print; only the progress is printed", async () => {
    const run = await start(goodRun());
    run.github.commentBefore(2, 7, "wanda", () => `/wright approve ${run.shownHash()}`);
    await run.watch(1);
    await run.watch(1);

    const said = (stage: string) => run.output.filter((line) => line.startsWith(`#7 ${stage} `)).map((line) => line.slice(`#7 ${stage} `.length));
    expect(said("intake")).toEqual(["note: reading the issue", "note: clear enough to start"]);
    expect(said("baseline")).toEqual([
      expect.stringMatching(/^note: cloned acme\/shop at [0-9a-f]{7} \(npm\)$/),
      "note: installing the dependencies",
      "print: added 214 packages in 3s",
      "note: running the tests: npm test",
      "print: ✓ total adds up the cart",
      "note: green, 1 test(s)",
    ]);
    expect(said("spec")).toContain("read: read src/cart.js for the spec-writer");
    expect(said("spec")).toContain("read: read src/cart.js for the planner");
    expect(said("build")).toContain("read: read src/cart.js for the builder");
    expect(said("build")).toContain("print: added 214 packages in 3s");
    expect(said("build").filter((line) => line.startsWith("print: ✗"))).not.toEqual([]);
    expect(said("review")).toContain("read: read src/cart.js for the reviewer");
    expect(said("review")).toContain("note: correctness: passed");

    // Every progress line of an agent is there, as it was printed.
    const progress = run.printed.flatMap((line) => /^ {4}#7 (baseline|spec|build|review): (.*)$/.exec(line)?.slice(1).join(" note: ") ?? []);
    expect(run.output.filter((line) => line.includes(" note: ") && !line.startsWith("#7 intake"))).toEqual(progress.map((line) => `#7 ${line}`));
    expect(run.printed.join("\n")).not.toMatch(/214 packages|for the builder/);
  });
});

describe("a lost store", () => {
  it("is rebuilt from the status comment's record: nothing paid for is done again, no comment is posted twice, and the cost carries on", async () => {
    const run = await start(goodRun());
    await run.watch(1);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for spec approval/);
    const costBefore = /AI models used for this issue so far: ([\d,]+) of/.exec(run.status())?.[1];
    expect(costBefore).toBeDefined();

    // The store is gone; a maintainer approves while Greenwright is down.
    await run.forgetStore();
    run.github.commentBefore(2, 7, "wanda", () => `/wright approve ${run.shownHash()}`);
    expect(await run.watch(1)).toBe(0);

    expect(run.printed).toContain("↻ #7: restored from its status comment [awaiting-spec-approval]");
    expect(run.printed).toContain("    #7: build → review → awaiting-pr-approval");
    // Intake, the spec and the plan ran once, before the store was lost.
    for (const agent of ["intake", "spec-writer", "planner"]) {
      expect(run.machine.asked.filter((ask) => ask.agent === agent)).toHaveLength(1);
    }
    const comments = run.github.issues.get(7)?.comments ?? [];
    expect(comments.filter((comment) => comment.body.includes(" step=status -->"))).toHaveLength(1);
    expect(comments.filter((comment) => comment.body.includes(" step=spec -->"))).toHaveLength(1);
    // The cost shown carries on from before, rather than starting again at zero.
    const tokensAfter = Number((/AI models used for this issue so far: ([\d,]+) of/.exec(run.status())?.[1] ?? "0").replaceAll(",", ""));
    expect(tokensAfter).toBeGreaterThan(Number((costBefore ?? "0").replaceAll(",", "")));
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);
    expect(run.machine.unscripted).toEqual([]);
  });
});

describe("what the store keeps for the dashboard (ADR-0024)", () => {
  /** A history as [to, source, actor]: the times are the clock's. */
  const moves = (history: Awaited<ReturnType<Replay["stored"]>>["history"]) => history.map(({ to, source, actor }) => [to, source, actor]);

  it("is the issue's title, its pull request, who moved it at each step, and when GitHub says it was merged", async () => {
    const run = await start(goodRun());
    run.github.labelBefore(2, 7, "wright:approve", "wanda");
    await run.watch(2);
    expect((await run.stored()).issue).toMatchObject({ title: "Discount codes", pull: 31, pickedUpAtMs: expect.any(Number) });

    // Renamed on GitHub, then merged, while Greenwright is not running.
    run.github.issues.set(7, { ...ISSUE_7, title: "Discount codes for members", comments: run.github.issues.get(7)?.comments ?? [] });
    await run.watch(1);
    expect((await run.stored()).issue).toMatchObject({ title: "Discount codes for members", pull: 31 });
    run.github.mergePull(31);
    await run.watch(1);

    const { issue, history } = await run.stored();
    expect(issue?.finishedAtMs).toBe(Date.parse(run.github.pulls[0]?.merged_at ?? ""));
    expect(moves(history)).toEqual([
      ["intake", "label", "tara"],
      ["baseline", "greenwright", undefined],
      ["spec-and-plan", "greenwright", undefined],
      ["awaiting-spec-approval", "greenwright", undefined],
      ["build", "label", "wanda"],
      ["review", "greenwright", undefined],
      ["awaiting-pr-approval", "greenwright", undefined],
      ["merged", "pull-request", undefined],
    ]);
  });

  it("names the person behind a command, and finds the title and pull request again after the store was lost", async () => {
    const run = await start(goodRun());
    await approveAndBuild(run);
    expect(moves((await run.stored()).history)).toContainEqual(["build", "comment", "wanda"]);

    await run.forgetStore();
    await run.watch(1);
    const { issue, history } = await run.stored();
    expect(issue).toMatchObject({ title: "Discount codes", pull: 31 });
    expect(issue).not.toHaveProperty("pickedUpAtMs");
    expect(moves(history)).toEqual([["awaiting-pr-approval", "restored", undefined]]);
  });
});

describe("a pull request a maintainer is done with (ADR-0024)", () => {
  it("ends the run when it is merged, though the merge closed the issue and took it off the list", async () => {
    const run = await start(goodRun());
    await approveAndBuild(run);
    // Nothing happened to it yet: the run goes on waiting.
    await run.watch(1);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);

    run.github.mergePull(31);
    expect(await run.watch(1)).toBe(0);
    expect(run.printed).toContain("  #7: pull request #31 was merged [merged]");
    expect(run.status()).toMatch(/^### Greenwright: Merged/);
    expect(run.status()).toContain("AI models used for this issue so far:");
    // The state label is gone; the trigger label is the maintainers' own.
    expect(run.github.labelsOf(7)).toEqual(["wright"]);

    // Over is over: the next start says and writes nothing more about it.
    const said = run.printed.length;
    await run.watch(1);
    expect(run.printed.slice(said).filter((line) => line.includes("#7"))).toEqual([]);
    expect(run.github.refused).toEqual([]);
    expect(run.github.unknown).toEqual([]);
  });

  it("cancels the run when it is closed without merging, and says which pull request that was", async () => {
    const run = await start(goodRun());
    await approveAndBuild(run);
    run.github.closePull(31);
    expect(await run.watch(1)).toBe(0);

    expect(run.printed).toContain("  #7: pull request #31 was closed without merging [cancelled]");
    expect(run.status()).toMatch(/^### Greenwright: Cancelled/);
    expect(run.status()).toContain("Pull request #31 was closed without merging, so this run was cancelled.");
    expect(run.github.labelsOf(7)).toEqual(["wright", "wright:cancelled"]);
    expect(run.github.unknown).toEqual([]);
  });
});

/** Polls 1 and 2: picked up and walked to the gate, then approved by a maintainer. */
async function approveAndBuild(run: Replay): Promise<void> {
  run.github.commentBefore(2, 7, "wanda", () => `/wright approve ${run.shownHash()}`);
  await run.watch(2);
}

describe("replays of real runs that went wrong", () => {
  it("#11: the planner's answer had no test for one criterion; it is asked again with the reason, and its second answer is used", async () => {
    const forgetful = { ...PLAN, tests: PLAN.tests.slice(0, 1) };
    const run = await start({ ...goodRun(), planner: [answers(forgetful), answers(PLAN)] });
    await run.watch(1);

    expect(run.machine.asked.filter((ask) => ask.agent === "planner")).toHaveLength(2);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for spec approval/);
    expect(run.github.issues.get(7)?.comments.some((comment) => comment.body.includes("unknown codes are refused"))).toBe(true);
  });

  it("#11: the builder's commit message was longer than 72 characters; it is cut at a word, not refused", async () => {
    const script = goodRun();
    script.builder![0] = builds(`test(red): SAVE10 takes 10% off every cart total, whatever is in the cart and whoever pays`, [RED_1]);
    const run = await start(script);
    await approveAndBuild(run);

    const [first] = run.github.branchMessages("greenwright/issue-7");
    expect(first?.split("\n")[0]?.length).toBeLessThanOrEqual(72);
    expect(first?.split("\n")[0]).toMatch(/…$/);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);
  });

  it("#11: the second test already passed after the first cycle's green commit; it is pushed as proof, with no green commit, and the reviewers are told", async () => {
    const script = goodRun();
    // The first green commit already refuses unknown codes.
    script.builder = [
      builds("test(red): SAVE10 takes 10% off", [RED_1]),
      builds("feat(green): SAVE10 takes 10% off", [GREEN_2]),
      builds("refactor: nothing to improve", []),
      builds("test(red): unknown codes are refused", [RED_2]),
    ];
    const run = await start(script);
    await approveAndBuild(run);

    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green", "cycle2.red"]);
    expect(run.github.pulls[0]?.body).toContain("passes without a change to production code");
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);
    expect(run.machine.unscripted).toEqual([]);
  });

  it("#11: the builder changed nothing in a red phase, finding the test already there; the cycle needs no commit", async () => {
    const script = goodRun();
    script.builder = [
      builds("test(red): SAVE10 takes 10% off", [RED_1]),
      builds("feat(green): SAVE10 takes 10% off", [GREEN_2]),
      builds("refactor: nothing to improve", []),
      builds("test(red): unknown codes are refused, which the cart's tests check already", []),
    ];
    const run = await start(script);
    await approveAndBuild(run);

    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green"]);
    expect(run.github.pulls[0]?.body).toContain("Cycle 2: the builder changed nothing, finding the test already in the repository");
  });

  it("#11: a red commit that changed production code instead of a test is refused, and the builder's next attempt, with the reasons, is used", async () => {
    const script = goodRun();
    script.builder!.unshift(builds("test(red): SAVE10 takes 10% off", [GREEN_1]));
    const run = await start(script);
    await approveAndBuild(run);

    const reds = run.machine.asked.filter((ask) => ask.agent === "builder" && ask.data.phase === "red" && ask.data.cycle === 1);
    expect(reds).toHaveLength(2);
    expect(String(reds[1]?.data.feedback)).toMatch(/a red commit must change a test file/);
    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green", "cycle2.red", "cycle2.green", "cycle2.refactor"]);
  });

  it("a refactor the verifier refuses twice is dropped; the green code stands and the build goes on", async () => {
    const broken = builds("refactor: keep the discounts in one table", [{ path: "src/cart.js", content: "export const total = () => 0;\n" }]);
    const script = goodRun();
    script.builder!.splice(2, 1, broken, broken);
    const run = await start(script);
    await approveAndBuild(run);

    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green", "cycle2.red", "cycle2.green", "cycle2.refactor"]);
    expect(run.github.pulls[0]?.body).toContain("Cycle 1 \\(refactor\\): dropped after 2 refused attempts; the green code stands");
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);
  });

  it("a reviewer asks for a change; the builder fixes it test first on the same pull request, and the second review passes", async () => {
    const finding = { path: "src/cart.js", line: 2, severity: "blocking", title: "A lower-case code is refused", detail: "save10 should work like SAVE10." };
    const fixTest = { path: "src/case.test.js", content: 'check("codes ignore case", "src/cart.js", "toUpperCase")\n' };
    const fix = {
      path: "src/cart.js",
      content: `${REFACTORED_2.content.replace("(cart, code) => {", "(cart, raw) => {\n  const code = raw?.toUpperCase();")}`,
    };
    const script = goodRun();
    script.reviewer = [
      answers({ verdict: "changes-requested", summary: "Codes must ignore case.", findings: [finding] }),
      answers(PASS),
      answers(PASS),
      answers(PASS),
    ];
    script.builder!.push(builds("test(red): codes ignore case", [fixTest]), builds("fix(green): codes ignore case", [fix]));
    const run = await start(script);
    await approveAndBuild(run);

    expect(run.printed).toContain("    #7: build → review → build → review → awaiting-pr-approval");
    expect(steps(run).slice(-2)).toEqual(["fix1.1.red", "fix1.1.green"]);
    // One pull request, updated; reviewed twice, at the head each time.
    expect(run.github.pulls).toHaveLength(1);
    const head = run.github.refs.get("greenwright/issue-7");
    expect(
      run.github.checkRuns.filter((check) => check.head_sha === head && check.name.startsWith("greenwright / review")).map((check) => check.conclusion),
    ).toEqual(["success", "success"]);
    expect(run.github.refused).toEqual([]);
  });

  it("a build that stops halfway is resumed by /wright retry from the commits it pushed, not from the start", async () => {
    const refused = builds("test(red): unknown codes are refused", [GREEN_2]);
    const script = goodRun();
    script.builder = [
      builds("test(red): SAVE10 takes 10% off", [RED_1]),
      builds("feat(green): SAVE10 takes 10% off", [GREEN_1]),
      builds("refactor: nothing to improve", []),
      refused,
      refused,
      refused,
      // After /wright retry:
      builds("test(red): unknown codes are refused", [RED_2]),
      builds("feat(green): refuse unknown codes with a RangeError", [GREEN_2]),
      builds("refactor: nothing to improve", []),
    ];
    const run = await start(script);
    await approveAndBuild(run);
    expect(run.status()).toMatch(/^### Greenwright: Failed/);
    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green"]);

    run.github.commentBefore(3, 7, "wanda", () => "/wright retry");
    await run.watch(1);
    expect(run.printed.some((line) => line.includes("carrying on from") && line.includes("after cycle 1 (green)"))).toBe(true);
    expect(steps(run)).toEqual(["cycle1.red", "cycle1.green", "cycle2.red", "cycle2.green"]);
    expect(run.status()).toMatch(/^### Greenwright: Waiting for pull request approval/);
  });
});

describe("the fake GitHub", () => {
  it("refuses a pull request from a token without contents: read, as GitHub did in #11 (not all refs are readable)", async () => {
    const run = await start(goodRun());
    const minted = await run.github.fetch("https://api.github.com/app/installations/4242/access_tokens", {
      method: "POST",
      body: JSON.stringify({ repositories: ["shop"], permissions: { pull_requests: "write" } }),
    });
    const { token } = (await minted.json()) as { token: string };
    const opened = await run.github.fetch("https://api.github.com/repos/acme/shop/pulls", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: "x", head: "greenwright/issue-7", base: "main", body: "x" }),
    });
    expect(opened.status).toBe(422);
    expect(await opened.json()).toEqual({ message: "Validation Failed: not all refs are readable" });
  });
});
