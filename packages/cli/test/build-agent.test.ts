import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { renderPlan } from "@greenwright/agents";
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
  { tests: [{ name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: total equals 45 but was 50" }], files: [], risks: [], dependencies: [], exempt: [], estimate: { tokens: 1000, minutes: 5 } },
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
  JSON.stringify({ status: 200, turns: 6, body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ message }) }] }, changes });

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-build-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/**
 * A fake machine and GitHub: git checks out PROJECT at BASE, the install
 * succeeds, the builder answers from `builder` in turn, and each test run
 * writes the next report of `reports`. Records what the builder was asked,
 * what was pushed, and the pull request.
 */
function fakeWorld(world: { builder: string[]; reports: string[]; comment?: string }) {
  const builderInputs: { request: { model: string; messages: { content: string }[] }; tools?: string }[] = [];
  const pushed: CommitToPush[] = [];
  const pulls: PullToOpen[] = [];
  const deleted: number[] = [];
  const printed: string[] = [];
  const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args, options) => {
    if (command === "git") {
      if (args.includes("checkout")) {
        const workspace = args[args.indexOf("-C") + 1] ?? "";
        for (const [path, content] of Object.entries(PROJECT)) {
          await mkdir(dirname(join(workspace, path)), { recursive: true });
          await writeFile(join(workspace, path), content);
        }
      }
      return reply(0, args.includes("rev-parse") ? `${BASE}\n` : "");
    }
    const name = args[args.indexOf("--name") + 1] ?? "";
    if (name.startsWith("greenwright-builder-")) {
      builderInputs.push(JSON.parse(options.input ?? "{}"));
      return reply(0, world.builder.shift() ?? JSON.stringify({ error: "turns" }));
    }
    if (name.startsWith("greenwright-verifier-")) {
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
    deleteBranch: async (number) => {
      deleted.push(number);
      return { ok: true, value: undefined };
    },
    push: async (commit) => {
      pushed.push(commit);
      pushes += 1;
      return { ok: true, value: { sha: String(pushes).repeat(40) } };
    },
    openPull: async (pull) => {
      pulls.push(pull);
      return { ok: true, value: { number: 31, url: "https://github.com/acme/shop/pull/31" } };
    },
    randomId: () => "5e1f00d5",
    print: (line) => printed.push(line),
  });
  return { build, builderInputs, pushed, pulls, deleted, printed };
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

    expect(world.deleted).toEqual([7]);
    expect(world.builderInputs.map((input) => [input.tools, input.request.model, dataOf(input).phase, dataOf(input).cycle])).toEqual([
      ["build", "claude-sonnet-5-5", "red", 1],
      ["build", "claude-sonnet-5-5", "green", 1],
    ]);
    expect(dataOf(world.builderInputs[0])).toMatchObject({ spec: FILES.spec, plan: FILES.plan, feedback: null });
    expect(world.pushed.map((commit) => [commit.step, commit.base, commit.parent, commit.manifest.message, commit.run])).toEqual([
      ["cycle1.red", BASE, BASE, "test(red): SAVE10 takes 10% off", "5e1f00d5"],
      ["cycle1.green", BASE, "1".repeat(40), "feat(green): SAVE10 takes 10% off", "5e1f00d5"],
    ]);
    expect(world.pulls).toHaveLength(1);
    expect(world.pulls[0]).toMatchObject({ issue: 7, run: "5e1f00d5", title: "Discount codes" });
    expect(world.pulls[0]?.body).toContain("Closes #7.");
    expect(world.pulls[0]?.body).toContain(`spec \`${SPEC_HASH.slice(0, 12)}\``);
    expect(world.pulls[0]?.body).toContain("1. SAVE10 takes 10% off (AC1)");
    expect(world.printed.at(-1)).toBe("    #7 build: pull request #31 opened: https://github.com/acme/shop/pull/31");
    expect(await runFolders()).toEqual([]);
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
      builder: [builderSays("test(red): SAVE10 takes 10% off", [RED_FILE]), builderSays("feat(green): SAVE10 takes 10% off", [GREEN_FILE]), builderSays("test(red): the cart's tests exist already", [])],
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

  it("fails a run in which the builder made no commit at all", async () => {
    const world = fakeWorld({ builder: [builderSays("test(red): SAVE10 is tested already", [])], reports: [junit()] });
    await expect(world.build(ISSUE, SPEC_HASH)).rejects.toThrow("the builder made no commit for any test of the plan, so there is nothing to review");
    expect(world.pulls).toEqual([]);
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
