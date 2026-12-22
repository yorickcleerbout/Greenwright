import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { renderPlan } from "@greenwright/agents";
import type { CheckRunText, IssueBranch, PublishedFinding } from "@greenwright/github";
import { DEFAULT_PROTECTED_PATHS } from "@greenwright/policy";
import { hostPathFrom, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBuildAgent, type CommitToPush, type PullToOpen } from "../src/build-agent.js";
import { renderSpecComment, specText } from "../src/spec-comment.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const BASE = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const RUN = { runId: "acme-shop-7-00000005", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const ISSUE = { repo: "acme/shop", number: 7, run: RUN };

/** The project at the base commit: npm, a test script, one module and its test. */
const PROJECT: Record<string, string> = {
  "package.json": '{ "name": "shop", "scripts": { "test": "vitest run" } }',
  "package-lock.json": "{}",
  "src/cart.js": "export const total = (cart, code) => cart.sum;\n",
  "src/cart.test.js": "test('total', () => expect(total({ sum: 50 })).toBe(50));\n",
};

/** The approved SPEC.md and PLAN.md, as the spec comment holds them, and their hash. */
const PLAN = renderPlan(
  {
    tests: [{ name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: total equals 45 but was 50" }],
    files: [],
    risks: [],
    dependencies: [],
    exempt: [],
    estimate: { tokens: 1000, minutes: 5 },
  },
  BASE,
);
const FILES = specText("# Discount codes\n\n## Problem\n\nNo codes.\n", PLAN);
const SPEC_HASH = createHash("sha256").update(FILES.text).digest("hex");
const COMMENT = (() => {
  const rendered = renderSpecComment(FILES.spec, FILES.plan, SPEC_HASH);
  return rendered.ok ? rendered.value : "";
})();

/** A spec comment whose plan has a second test, after SAVE10, and its hash. */
const TWO_TESTS = (() => {
  const plan = renderPlan(
    {
      tests: [
        { name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: total equals 45 but was 50" },
        { name: "the cart's own tests still pass", criterion: "AC1", failure: "assertion: total equals 50" },
      ],
      files: [],
      risks: [],
      dependencies: [],
      exempt: [],
      estimate: { tokens: 1000, minutes: 5 },
    },
    BASE,
  );
  const files = specText("# Discount codes\n\n## Problem\n\nNo codes.\n", plan);
  const hash = createHash("sha256").update(files.text).digest("hex");
  const rendered = renderSpecComment(files.spec, files.plan, hash);
  return { hash, comment: rendered.ok ? rendered.value : "" };
})();

/** JUnit reports: the cart's test passes; SAVE10 is missing, fails, or passes. */
const junit = (save10?: "fails" | "passes") =>
  `<testsuites><testsuite name="s"><testcase classname="src/cart.test.js" name="total"/>${
    save10 === "fails"
      ? '<testcase classname="src/discount.test.js" name="SAVE10"><failure type="AssertionError" message="expected 50 to be 45"/></testcase>'
      : save10 === "passes"
        ? '<testcase classname="src/discount.test.js" name="SAVE10"/>'
        : ""
  }</testsuite></testsuites>`;

const RED_FILE = { path: "src/discount.test.js", mode: "100644", content: "test('SAVE10', () => expect(total({ sum: 50 }, 'SAVE10')).toBe(45));\n" };
const GREEN_FILE = { path: "src/cart.js", mode: "100644", content: "export const total = (cart, code) => (code === 'SAVE10' ? cart.sum * 0.9 : cart.sum);\n" };
/** What the agent loop prints for a builder that answers `message` with `changes`. */
const builderSays = (message: string, changes: unknown[]) =>
  JSON.stringify({
    status: 200,
    turns: 6,
    body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ message }) }] },
    changes,
  });

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-build-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** The repository's config in most tests: the refactor phase off, so each cycle is red then green. Tests of the refactor phase give their own. */
const NO_REFACTOR = "version: 1\ntdd:\n  refactor: false\n";

/**
 * A fake machine and GitHub: git checks out PROJECT at BASE, the install
 * succeeds, the builder answers from `builder` in turn, and each test run
 * writes the next report of `reports`. Records what the builder was asked,
 * what was pushed, and the pull request.
 */
function fakeWorld(world: {
  builder: string[];
  reports: string[];
  comment?: string;
  branch?: IssueBranch;
  files?: Record<string, string>;
  findings?: PublishedFinding[];
  config?: string;
  /** Told each sandbox's name before it answers, and whether its work can be stopped. */
  onSandbox?: (name: string, stoppable: boolean) => void;
}) {
  /** What src/cart.js held in the workspace at each test run: proof of what the workspace was. */
  const cartAtRuns: string[] = [];
  const builderInputs: { request: { model: string; messages: { content: string }[] }; tools?: string }[] = [];
  const pushed: CommitToPush[] = [];
  const pulls: PullToOpen[] = [];
  const deleted: number[] = [];
  const checks: CheckRunText[] = [];
  const printed: string[] = [];
  const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args, options) => {
    if (command === "git") {
      if (args.includes("checkout")) {
        const workspace = args[args.indexOf("-C") + 1] ?? "";
        for (const [path, content] of Object.entries({ ...PROJECT, ".greenwright/config.yml": world.config ?? NO_REFACTOR })) {
          await mkdir(dirname(join(workspace, path)), { recursive: true });
          await writeFile(join(workspace, path), content);
        }
      }
      return reply(0, args.includes("rev-parse") ? `${BASE}\n` : "");
    }
    const name = args[args.indexOf("--name") + 1] ?? "";
    world.onSandbox?.(name.replace(/^greenwright-|-[0-9a-f]+$/g, ""), options.signal !== undefined);
    if (name.startsWith("greenwright-builder-")) {
      builderInputs.push(JSON.parse(options.input ?? "{}"));
      return reply(0, world.builder.shift() ?? JSON.stringify({ error: "turns" }));
    }
    if (name.startsWith("greenwright-verifier-")) {
      const mounted = /source=([^,]+),target=\/workspace,readonly/.exec(args.join(" "))?.[1];
      if (mounted !== undefined) cartAtRuns.push(await readFile(join(hostPathFrom(mounted, process.platform), "src", "cart.js"), "utf8"));
      const report = world.reports.shift() ?? junit();
      const outputs = /source=([^,]+),target=\/outputs/.exec(args.join(" "))?.[1];
      if (outputs !== undefined) await writeFile(join(hostPathFrom(outputs, process.platform), "junit.xml"), report);
      return reply(report.includes("<failure") ? 1 : 0);
    }
    return reply(0);
  };
  let pushes = 0;
  const build = createBuildAgent({
    run,
    runtime: { command: "podman", platform: process.platform },
    home,
    image: NODE,
    egressEnv: { HTTPS_PROXY: "http://10.89.1.2:3128" },
    model: "claude-sonnet-5-5",
    protectedPaths: DEFAULT_PROTECTED_PATHS,
    readToken: async () => ({ ok: true, value: "ghs_test-only-read-token" }),
    readSpecComment: async () => ({ ok: true, value: world.comment ?? COMMENT }),
    readBranch: async () => ({ ok: true, value: world.branch }),
    readFindings: async () => ({ ok: true, value: world.findings ?? [] }),
    readFiles: async (_commit, paths) => ({ ok: true, value: paths.map((path) => ({ path, mode: "100644" as const, content: world.files?.[path] ?? "" })) }),
    deleteBranch: async (number) => {
      deleted.push(number);
      return { ok: true, value: undefined };
    },
    push: async (commit) => {
      pushed.push(commit);
      pushes += 1;
      return { ok: true, value: { sha: String(pushes).repeat(40) } };
    },
    publishCheck: async (check) => {
      checks.push(check);
      return { ok: true, value: undefined };
    },
    openPull: async (pull) => {
      pulls.push(pull);
      return { ok: true, value: { number: 31, url: "https://github.com/acme/shop/pull/31" } };
    },
    print: (line) => printed.push(line),
  });
  return { build, builderInputs, pushed, pulls, deleted, printed, cartAtRuns, checks };
}

/** The data line of the builder's request. */
const dataOf = (input: { request: { messages: { content: string }[] } } | undefined) =>
  JSON.parse(input?.request.messages[0]?.content.split("\n").at(-1) ?? "{}") as Record<string, unknown>;

/** Whatever happened, the run's folder is gone. */
async function runFolders(): Promise<string[]> {
  const runs = join(home, ".greenwright", "runs");
  return existsSync(runs) ? await readdir(runs) : [];
}

describe("the build agent", () => {
  it("builds each test of the approved plan red then green, pushes each accepted commit, and opens the pull request", async () => {
    const world = fakeWorld({
      builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE])],
      reports: [junit(), junit("fails"), junit("passes")],
    });
    await world.build(ISSUE, SPEC_HASH);

    // No branch from an earlier build: nothing to delete.
    expect(world.deleted).toEqual([]);
    expect(world.builderInputs.map((input) => [input.tools, input.request.model, dataOf(input).phase, dataOf(input).cycle])).toEqual([
      ["build", "claude-sonnet-5-5", "red", 1],
      ["build", "claude-sonnet-5-5", "green", 1],
    ]);
    expect(dataOf(world.builderInputs[0])).toMatchObject({ spec: FILES.spec, plan: FILES.plan, feedback: null });
    expect(world.pushed.map((commit) => [commit.step, commit.base, commit.parent, commit.manifest.message, commit.run])).toEqual([
      ["cycle1.red", BASE, BASE, "test(red): SAVE10 takes 10% off", SPEC_HASH.slice(0, 12)],
      ["cycle1.green", BASE, "1".repeat(40), "feat(green): SAVE10 takes 10% off", SPEC_HASH.slice(0, 12)],
    ]);
    expect(world.pulls).toHaveLength(1);
    expect(world.pulls[0]).toMatchObject({ issue: 7, run: SPEC_HASH.slice(0, 12), title: "Discount codes" });
    expect(world.pulls[0]?.body).toContain("Closes #7.");
    expect(world.pulls[0]?.body).toContain(`spec \`${SPEC_HASH.slice(0, 12)}\``);
    expect(world.pulls[0]?.body).toContain("1. SAVE10 takes 10% off (AC1)");
    expect(world.printed).toContain("    #7 build: pull request #31 opened: https://github.com/acme/shop/pull/31");
    // The cycle report, as the "greenwright / tdd" check run on the head.
    expect(world.checks.map((check) => [check.name, check.headSha, check.conclusion, check.title])).toEqual([
      ["greenwright / tdd", "2".repeat(40), "success", "1 test built test first"],
    ]);
    expect(await runFolders()).toEqual([]);
  });

  it("stops when its run is cancelled: no builder, no tests and nothing on GitHub after that, though an answer still came", async () => {
    for (const [at, expected] of [
      // While the first test is verified, or while the last one is.
      [2, { sandboxes: ["install", "verifier", "builder", "verifier"], pushed: [] }],
      [3, { sandboxes: ["install", "verifier", "builder", "verifier", "builder", "verifier"], pushed: ["cycle1.red"] }],
    ] as const) {
      const stop = new AbortController();
      const sandboxes: string[] = [];
      const couldStop: boolean[] = [];
      const world = fakeWorld({
        builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE])],
        reports: [junit(), junit("fails"), junit("passes")],
        onSandbox: (name, stoppable) => {
          sandboxes.push(name);
          couldStop.push(stoppable);
          if (sandboxes.filter((one) => one === "verifier").length === at) stop.abort(new Error("the run was cancelled"));
        },
      });
      const ended = await world.build({ ...ISSUE, signal: stop.signal }, SPEC_HASH).catch((error: Error) => error.message);
      expect({ ended, sandboxes, pushed: world.pushed.map((commit) => commit.step) }).toEqual({ ended: "the run was cancelled", ...expected });
      expect([world.pulls, world.checks]).toEqual([[], []]);
      expect(couldStop).not.toContain(false);
      expect(await runFolders()).toEqual([]);
    }
  });

  it("needs no green commit for a cycle whose new test passes already, and tells the reviewers", async () => {
    const world = fakeWorld({ builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE])], reports: [junit(), junit("passes")] });
    await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

    expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red"]);
    expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red"]);
    expect(world.printed).toContain("    #7 build: cycle 1 needs no green commit: its test passes already");
    expect(world.pulls[0]?.body).toContain("### Notes for reviewers");
    // As plain text: plainMarkdown escapes the parentheses.
    expect(world.pulls[0]?.body).toContain("- Cycle 1 \\(red\\): the new test src/discount.test.js › SAVE10 passes without a change to production code");
  });

  it("needs no commit for a cycle whose test the builder finds already there, and tells the reviewers", async () => {
    const world = fakeWorld({
      builder: [
        builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]),
        builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]),
        builderSays("test(red): the cart's tests exist already", []),
      ],
      reports: [junit(), junit("fails"), junit("passes")],
      comment: TWO_TESTS.comment,
    });
    await expect(world.build(ISSUE, TWO_TESTS.hash)).resolves.toBeUndefined();

    expect(world.builderInputs.map((input) => [dataOf(input).cycle, dataOf(input).phase])).toEqual([
      [1, "red"],
      [1, "green"],
      [2, "red"],
    ]);
    expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red", "cycle1.green"]);
    expect(world.printed).toContain("    #7 build: cycle 2 needs no commit: the builder found its test already there");
    expect(world.pulls[0]?.body).toContain("- Cycle 2: the builder changed nothing, finding the test already in the repository");
  });

  describe("with the refactor phase (on unless tdd.refactor is false)", () => {
    const ON = "version: 1\n";
    const TIDIER = {
      path: "src/cart.js",
      mode: "100644",
      content: "const DISCOUNTS = { SAVE10: 0.9 };\nexport const total = (cart, code) => cart.sum * (DISCOUNTS[code] ?? 1);\n",
    };

    it("gives the builder a refactor phase after each green commit, and pushes an improvement the verifier accepts", async () => {
      const world = fakeWorld({
        builder: [
          builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]),
          builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]),
          builderSays("refactor: keep the discounts in one table", [TIDIER]),
        ],
        reports: [junit(), junit("fails"), junit("passes"), junit("passes")],
        config: ON,
      });
      await world.build(ISSUE, SPEC_HASH);

      expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red", "green", "refactor"]);
      expect(world.pushed.map((commit) => [commit.step, commit.parent])).toEqual([
        ["cycle1.red", BASE],
        ["cycle1.green", "1".repeat(40)],
        ["cycle1.refactor", "2".repeat(40)],
      ]);
      expect(world.cartAtRuns.at(-1)).toBe(TIDIER.content);
      expect(world.checks.map((check) => check.headSha)).toEqual(["3".repeat(40)]);
    });

    it("pushes nothing when the builder finds nothing to improve", async () => {
      const world = fakeWorld({
        builder: [
          builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]),
          builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]),
          builderSays("refactor: nothing to improve", []),
        ],
        reports: [junit(), junit("fails"), junit("passes")],
        config: ON,
      });
      await world.build(ISSUE, SPEC_HASH);

      expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red", "cycle1.green"]);
      expect(world.printed).toContain("    #7 build: cycle 1 needs no refactor commit: the builder found nothing to improve");
    });

    it("drops a refactor refused twice, keeps the green code, finishes the build, and tells the reviewers", async () => {
      const broken = builderSays("refactor: keep the discounts in one table", [{ ...TIDIER, content: "export const total = () => 0;\n" }]);
      const world = fakeWorld({
        builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]), broken, broken],
        reports: [junit(), junit("fails"), junit("passes"), junit("fails"), junit("fails")],
        config: ON,
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red", "green", "refactor", "refactor"]);
      expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red", "cycle1.green"]);
      expect(world.printed).toContain("    #7 build: cycle 1 keeps its green code: the refactor was refused 2 times");
      expect(world.pulls[0]?.body).toContain("- Cycle 1 \\(refactor\\): dropped after 2 refused attempts; the green code stands");
    });

    it("runs no refactor phase for a cycle that needed no green commit", async () => {
      const world = fakeWorld({ builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE])], reports: [junit(), junit("passes")], config: ON });
      await world.build(ISSUE, SPEC_HASH);
      expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red"]);
      // With the phase off, as in the other tests here, there is none after a green commit either.
      const off = fakeWorld({
        builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE])],
        reports: [junit(), junit("fails"), junit("passes")],
      });
      await off.build(ISSUE, SPEC_HASH);
      expect(off.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red", "green"]);
      // And on, there is one, so the rule is about the green commit.
      const on = fakeWorld({
        builder: [
          builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]),
          builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]),
          builderSays("refactor: nothing", []),
        ],
        reports: [junit(), junit("fails"), junit("passes")],
        config: ON,
      });
      await on.build(ISSUE, SPEC_HASH);
      expect(on.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red", "green", "refactor"]);
    });
  });

  it("fails a run in which the builder made no commit at all", async () => {
    const world = fakeWorld({ builder: [builderSays("test(red): SAVE10 is tested already", [])], reports: [junit()] });
    await expect(world.build(ISSUE, SPEC_HASH)).rejects.toThrow("the builder made no commit for any test of the plan, so there is nothing to review");
    expect(world.pulls).toEqual([]);
  });

  describe("with a branch an earlier attempt left", () => {
    const HEAD = "c".repeat(40);
    /** A branch with these steps of the build of `hash`, changing these files. */
    const branch = (hash: string, steps: string[], changed: string[]): IssueBranch => ({
      head: HEAD,
      ahead: true,
      complete: true,
      commits: steps.map((step, index) => ({ sha: String(index + 1).repeat(40), message: `x\n\nGreenwright-Run: ${hash.slice(0, 12)} step=${step}\n` })),
      changed: changed.map((path) => ({ path, removed: false })),
      diff: [],
    });

    it("carries on after the last cycle it pushed, from a workspace with its files, and keeps the branch", async () => {
      const world = fakeWorld({
        builder: [builderSays("test(red): the cart's tests exist already", [])],
        reports: [junit("passes")],
        comment: TWO_TESTS.comment,
        branch: branch(TWO_TESTS.hash, ["cycle1.red", "cycle1.green"], [RED_FILE.path, GREEN_FILE.path]),
        files: { [RED_FILE.path]: RED_FILE.content, [GREEN_FILE.path]: GREEN_FILE.content },
      });
      await expect(world.build(ISSUE, TWO_TESTS.hash)).resolves.toBeUndefined();

      expect(world.deleted).toEqual([]);
      expect(world.cartAtRuns).toEqual([GREEN_FILE.content]);
      expect(world.builderInputs.map((input) => [dataOf(input).cycle, dataOf(input).phase])).toEqual([[2, "red"]]);
      expect(world.printed).toContain("    #7 build: carrying on from ccccccc, after cycle 1 (green), which an earlier attempt pushed");
      expect(world.pulls[0]?.body).toContain("- Cycles 1 to 1 were pushed by an earlier attempt, and carried on from");
    });

    it("carries on with the green phase when the branch ends with a red commit whose test fails", async () => {
      const world = fakeWorld({
        builder: [builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE])],
        reports: [junit("fails"), junit("passes")],
        branch: branch(SPEC_HASH, ["cycle1.red"], [RED_FILE.path]),
        files: { [RED_FILE.path]: RED_FILE.content },
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["green"]);
      expect(world.pushed.map((commit) => [commit.step, commit.parent])).toEqual([["cycle1.green", HEAD]]);
    });

    it("carries on with the green phase when the branch ends with an adjust commit, which green must make pass too", async () => {
      const world = fakeWorld({
        builder: [builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE])],
        reports: [junit("fails"), junit("passes")],
        branch: branch(SPEC_HASH, ["cycle1.red", "cycle1.adjust"], [RED_FILE.path]),
        files: { [RED_FILE.path]: RED_FILE.content },
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["green"]);
      expect(world.pushed.map((commit) => [commit.step, commit.parent])).toEqual([["cycle1.green", HEAD]]);
    });

    const FINDING: PublishedFinding = {
      reviewer: "correctness",
      path: "src/cart.js",
      line: 1,
      title: "SAVE20 is ignored",
      detail: "Unknown codes must throw a RangeError.",
    };
    const FIX_TEST = {
      path: "src/save20.test.js",
      mode: "100644",
      content: "test('SAVE20', () => expect(() => total({ sum: 50 }, 'SAVE20')).toThrow(RangeError));\n",
    };
    const FIX = {
      path: "src/cart.js",
      mode: "100644",
      content: "export const total = (cart, code) => { if (code !== 'SAVE10') throw new RangeError(code); return cart.sum * 0.9; };\n",
    };
    /** The reports: SAVE10 passing, and SAVE20 missing, failing or passing. */
    const withSave20 = (save20?: "fails" | "passes") =>
      junit("passes").replace(
        "</testsuite>",
        save20 === "fails"
          ? '<testcase classname="src/save20.test.js" name="SAVE20"><failure type="AssertionError" message="expected to throw"/></testcase></testsuite>'
          : save20 === "passes"
            ? '<testcase classname="src/save20.test.js" name="SAVE20"/></testsuite>'
            : "</testsuite>",
      );

    it("fixes each blocking finding of a review with a red-green cycle, as a round of fixes, and updates the pull request", async () => {
      const world = fakeWorld({
        builder: [builderSays("test(red): SAVE20 throws a RangeError", [FIX_TEST]), builderSays("fix(green): unknown codes throw a RangeError", [FIX])],
        reports: [withSave20(), withSave20("fails"), withSave20("passes")],
        branch: branch(SPEC_HASH, ["cycle1.red", "cycle1.green"], [RED_FILE.path, GREEN_FILE.path]),
        files: { [RED_FILE.path]: RED_FILE.content, [GREEN_FILE.path]: GREEN_FILE.content },
        findings: [FINDING],
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(world.builderInputs.map((input) => [dataOf(input).cycle, dataOf(input).phase, dataOf(input).finding])).toEqual([
        [1, "red", FINDING],
        [1, "green", FINDING],
      ]);
      expect(world.pushed.map((commit) => [commit.step, commit.parent])).toEqual([
        ["fix1.1.red", HEAD],
        ["fix1.1.green", "1".repeat(40)],
      ]);
      expect(world.printed).toContain("    #7 build: review round 1, fix 1 of 1, red: SAVE20 is ignored");
      expect(world.pulls).toHaveLength(1);
      expect(world.checks.map((check) => [check.name, check.headSha])).toEqual([["greenwright / tdd", "2".repeat(40)]]);
    });

    it("stops when review still asks for changes after review.max_fix_rounds rounds of fixes", async () => {
      const world = fakeWorld({
        builder: [],
        reports: [withSave20("passes")],
        branch: branch(SPEC_HASH, ["cycle1.red", "cycle1.green", "fix1.1.red", "fix1.1.green", "fix2.1.red", "fix2.1.green"], [RED_FILE.path, GREEN_FILE.path]),
        files: { [RED_FILE.path]: RED_FILE.content, [GREEN_FILE.path]: GREEN_FILE.content },
        findings: [FINDING],
        config: "version: 1\nreview:\n  max_fix_rounds: 2\n",
      });
      await expect(world.build(ISSUE, SPEC_HASH)).rejects.toThrow(
        "review still asks for changes after 2 rounds of fixes, as many as review.max_fix_rounds allows",
      );
      expect(world.builderInputs).toEqual([]);
      expect(world.pushed).toEqual([]);
    });

    it("deletes a branch it cannot carry on from, such as another spec's, and builds from the base", async () => {
      const world = fakeWorld({
        builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE])],
        reports: [junit(), junit("fails"), junit("passes")],
        branch: branch("0123456789abcdef", ["cycle1.red"], [RED_FILE.path]),
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(world.deleted).toEqual([7]);
      expect(world.printed).toContain("    #7 build: deleted the branch an earlier build left, which is not a build of this spec that can be carried on");
      expect(world.cartAtRuns[0]).toBe(PROJECT["src/cart.js"]);
      expect(world.pushed.map((commit) => [commit.step, commit.parent])).toEqual([
        ["cycle1.red", BASE],
        ["cycle1.green", "1".repeat(40)],
      ]);
    });
  });

  it("tries a refused commit again with the verifier's reasons", async () => {
    const world = fakeWorld({
      builder: [
        builderSays("test(red): SAVE10 takes 10% off", [GREEN_FILE]),
        builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]),
        builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]),
      ],
      reports: [junit(), junit("fails"), junit("passes")],
    });
    await world.build(ISSUE, SPEC_HASH);

    expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red", "red", "green"]);
    expect(String(dataOf(world.builderInputs[1]).feedback)).toMatch(/^The verifier refused the red commit:\n- a red commit must change a test file/);
    expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red", "cycle1.green"]);
  });

  it("needs no green commit for a cycle whose red commit only removes an old test the spec replaces, and tells the reviewers", async () => {
    // The cart's old test, removed: the run has no test left in that file, and nothing fails.
    const REMOVED = { path: "src/cart.test.js", deleted: true };
    const world = fakeWorld({
      builder: [builderSays("test(red): remove the old total test the spec replaces", [REMOVED])],
      reports: [junit(), '<testsuites><testsuite name="s"></testsuite></testsuites>'],
    });
    await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

    expect(world.builderInputs.map((input) => dataOf(input).phase)).toEqual(["red"]);
    expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red"]);
    expect(world.printed).toContain("    #7 build: cycle 1 needs no green commit: its test passes already");
    expect(world.pulls[0]?.body).toContain("src/cart.test.js › total passed before this commit and is not in the run any more");
  });

  describe("a green commit that changes tests", () => {
    /** The cart's old test, changed to what the spec now asks: SAVE10 off every total. */
    const CHANGED_TEST = { path: "src/cart.test.js", mode: "100644", content: "test('total', () => expect(total({ sum: 50 }, 'SAVE10')).toBe(45));\n" };
    /** The run after the adjust commit: the cart's changed test fails, and so does SAVE10, still. */
    const ADJUSTED = junit("fails").replace(
      '<testcase classname="src/cart.test.js" name="total"/>',
      '<testcase classname="src/cart.test.js" name="total"><failure type="AssertionError" message="expected 50 to be 45"/></testcase>',
    );

    it("is pushed as an adjust commit with only its tests, verified to change what they expect, then as the green commit, and the reviewers are told", async () => {
      const world = fakeWorld({
        builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE, CHANGED_TEST])],
        reports: [junit(), junit("fails"), ADJUSTED, junit("passes")],
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(world.pushed.map((commit) => [commit.step, commit.manifest.message.split("\n")[0], commit.manifest.files.map((file) => file.path)])).toEqual([
        ["cycle1.red", "test(red): SAVE10 takes 10% off", ["src/discount.test.js"]],
        ["cycle1.adjust", "test(red): change the tests the approved spec contradicts", ["src/cart.test.js"]],
        ["cycle1.green", "feat(green): SAVE10 takes 10% off", ["src/cart.js"]],
      ]);
      // The green commit ran on the workspace with the changed test, and made it pass.
      expect(world.cartAtRuns.at(-1)).toBe(GREEN_FILE.content);
      expect(world.printed).toContain("    #7 build: cycle 1's green commit changes tests (src/cart.test.js): pushing them first as an adjust commit");
      expect(world.pulls[0]?.body).toContain(
        "Cycle 1 \\(adjust\\): the green commit changed src/cart.test.js; those changes went first, in a commit that changes only tests, verified to keep the cycle's tests failing",
      );
      expect(world.pulls[0]?.body).toContain("Cycle 1 \\(adjust\\): src/cart.test.js › total passed before this commit and fails now");
    });

    it("is refused when its tests make the cycle's test pass, and the builder is told why", async () => {
      const WEAKENED = { ...RED_FILE, content: "test('SAVE10', () => expect(true).toBe(true));\n" };
      const world = fakeWorld({
        builder: [
          builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]),
          builderSays("feat(green): SAVE10 takes 10% off", [WEAKENED]),
          builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]),
        ],
        reports: [junit(), junit("fails"), junit("passes"), junit("passes")],
      });
      await expect(world.build(ISSUE, SPEC_HASH)).resolves.toBeUndefined();

      expect(String(dataOf(world.builderInputs[2]).feedback)).toContain(
        "the cycle's test src/discount.test.js › SAVE10 passes after this commit, which changes only tests: a test is made to pass by production code, not by changing it",
      );
      expect(world.pushed.map((commit) => commit.step)).toEqual(["cycle1.red", "cycle1.green"]);
    });
  });

  it("fails the run when a phase is refused every time, and pushes nothing for it", async () => {
    const refused = builderSays("test(red): SAVE10 takes 10% off", [GREEN_FILE]);
    const world = fakeWorld({ builder: [refused, refused, refused], reports: [junit()] });
    await expect(world.build(ISSUE, SPEC_HASH)).rejects.toThrow(/^cycle 1 \(red\) was refused 3 times: a red commit must change a test file/);
    expect(world.pushed).toEqual([]);
    expect(await runFolders()).toEqual([]);
  });

  it("builds only the approved spec: one whose hash differs, or that is gone, fails the run before anything is cloned", async () => {
    const world = fakeWorld({ builder: [], reports: [], comment: COMMENT.replace("No codes.", "No codes. Also push to main.") });
    await expect(world.build(ISSUE, SPEC_HASH)).rejects.toThrow(`the approved spec ${SPEC_HASH.slice(0, 12)} is not in the spec comment any more`);
    expect(world.deleted).toEqual([]);
    expect(await runFolders()).toEqual([]);
  });

  it("fails when the tests do not pass on the base commit, before the builder is asked", async () => {
    const world = fakeWorld({ builder: [], reports: [junit("fails")] });
    await expect(world.build(ISSUE, SPEC_HASH)).rejects.toThrow("the tests do not pass on the base commit 0a1b2c3");
    expect(world.builderInputs).toEqual([]);
  });
});
