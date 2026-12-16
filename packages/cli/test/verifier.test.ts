import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_TEST_PATHS, type Manifest } from "@greenwright/policy";
import { hostPathFrom, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TestPlan } from "../src/tests.js";
import { verifyPhase, type VerifyRequest } from "../src/verifier.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const JUNIT: TestPlan = { command: ["npm", "test"], report: "junit" };
const RULES = { testPaths: DEFAULT_TEST_PATHS, maxStubLines: 30 };
const CART = "export const total = (cart, code) => cart.sum;\n";
const BEFORE = [{ name: "cart.test.js › totals the prices", outcome: "passed" as const }];

/** A report with the cart's test passing, and whatever `more` adds. */
const report = (more = "") => `<testsuites><testsuite name="t"><testcase classname="cart.test.js" name="totals the prices"/>${more}</testsuite></testsuites>`;
const SAVE10_FAILS = '<testcase classname="discount.test.js" name="SAVE10"><failure type="AssertionError" message="expected 50 to be 45"/></testcase>';
const SAVE10_PASSES = '<testcase classname="discount.test.js" name="SAVE10"/>';

const RED: Manifest = {
  message: "test(red): SAVE10 takes 10% off",
  files: [{ path: "src/discount.test.js", mode: "100644", content: "test('SAVE10', () => expect(total({ sum: 50 }, 'SAVE10')).toBe(45));\n" }],
};
const GREEN: Manifest = {
  message: "feat(green): SAVE10 takes 10% off",
  files: [{ path: "src/cart.js", mode: "100644", content: "export const total = (cart, code) => (code === 'SAVE10' ? cart.sum * 0.9 : cart.sum);\n" }],
};

let base: string;
let folders: { workspace: string; dependencies: string; outputs: string };
beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "greenwright-verifier-"));
  folders = { workspace: join(base, "workspace"), dependencies: join(base, "deps"), outputs: join(base, "outputs-1") };
  await mkdir(join(folders.workspace, "src"), { recursive: true });
  await mkdir(join(folders.dependencies, "node_modules"), { recursive: true });
  await writeFile(join(folders.workspace, "src", "cart.js"), CART);
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** A fake runtime whose test run ends with `exitCode` after writing `junit` (if given) to /outputs. */
function fakeRuntime(exitCode: number, junit?: string, stdout = "") {
  const calls: (readonly string[])[] = [];
  const run: RunProcess = async (_command, args) => {
    calls.push(args);
    const outputs = args.find((arg) => arg.endsWith(",target=/outputs"));
    const source = outputs === undefined ? undefined : /source=([^,]+)/.exec(outputs)?.[1];
    if (source !== undefined && junit !== undefined) await writeFile(join(hostPathFrom(source, process.platform), "junit.xml"), junit);
    const answer: ProcessOutcome = { ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } };
    return answer;
  };
  return { deps: { run, runtime: { command: "podman" as const, platform: process.platform }, image: NODE, randomId: () => "00000004" }, calls };
}

const request = (phase: VerifyRequest["phase"], manifest: Manifest, context: VerifyRequest["context"] = {}): VerifyRequest => ({
  phase,
  manifest,
  folders,
  plan: JUNIT,
  rules: RULES,
  context,
});

describe("verifyPhase", () => {
  it("accepts a red commit whose new test fails on an assertion, runs it in the verifier's sandbox, and leaves it applied", async () => {
    const { deps, calls } = fakeRuntime(1, report(SAVE10_FAILS));
    const verdict = await verifyPhase(deps, request("red", RED, { before: BEFORE, expectedFailure: "total is 45, not 50" }));

    expect(verdict).toEqual({
      accepted: true,
      problems: [],
      notes: [],
      failing: ["discount.test.js › SAVE10"],
      tests: [...BEFORE, { name: "discount.test.js › SAVE10", outcome: "failed", message: "AssertionError: expected 50 to be 45" }],
      feedback: "",
    });
    expect(calls[0]?.join(" ")).toContain("--name greenwright-verifier-00000004");
    expect(await readFile(join(folders.workspace, "src", "discount.test.js"), "utf8")).toBe(
      RED.files[0] && "content" in RED.files[0] ? RED.files[0].content : "",
    );
  });

  it("accepts a red commit that changes only tests and whose new test passes already, saying the cycle needs no green commit", async () => {
    const { deps } = fakeRuntime(0, report(SAVE10_PASSES));
    const verdict = await verifyPhase(deps, request("red", RED, { before: BEFORE }));
    expect(verdict).toMatchObject({ accepted: true, problems: [], failing: [], covered: ["discount.test.js › SAVE10"] });
    expect(verdict.notes).toEqual([
      "the new test discount.test.js › SAVE10 passes without a change to production code: the behaviour is already there, so this cycle needs no green commit",
    ]);
  });

  it("refuses a commit that breaks its phase's rules before running anything, and undoes it", async () => {
    const { deps, calls } = fakeRuntime(0, report());
    const verdict = await verifyPhase(deps, request("red", GREEN));

    expect(verdict).toMatchObject({ accepted: false, tests: undefined });
    expect(verdict.feedback).toBe(
      "The verifier refused the red commit:\n- a red commit must change a test file (tdd.test_paths), and this one changes none\n" +
        "- src/cart.js: a red commit may only add lines to production code, and this one changes or removes some",
    );
    expect(calls).toEqual([]);
    expect(await readFile(join(folders.workspace, "src", "cart.js"), "utf8")).toBe(CART);
  });

  it("refuses a green commit whose run still fails, names the failures, and undoes it", async () => {
    const { deps } = fakeRuntime(1, report(SAVE10_FAILS));
    const verdict = await verifyPhase(deps, request("green", GREEN, { before: BEFORE, cycleTests: ["discount.test.js › SAVE10"] }));

    expect(verdict).toMatchObject({ accepted: false, problems: ['discount.test.js › SAVE10 fails: "AssertionError: expected 50 to be 45"'] });
    expect(verdict.feedback).toContain('- discount.test.js › SAVE10 fails: "AssertionError: expected 50 to be 45"');
    expect(await readFile(join(folders.workspace, "src", "cart.js"), "utf8")).toBe(CART);
  });

  it("accepts a green commit whose run passes, with the cycle's test", async () => {
    const { deps } = fakeRuntime(0, report(SAVE10_PASSES));
    const verdict = await verifyPhase(deps, request("green", GREEN, { before: BEFORE, cycleTests: ["discount.test.js › SAVE10"] }));
    expect(verdict).toMatchObject({ accepted: true, problems: [], feedback: "" });
    expect(await readFile(join(folders.workspace, "src", "cart.js"), "utf8")).toBe(GREEN.files[0] && "content" in GREEN.files[0] ? GREEN.files[0].content : "");
  });

  it("refuses a commit the tests give no result for, and undoes it", async () => {
    const { deps } = fakeRuntime(1);
    const verdict = await verifyPhase(deps, request("red", RED, { before: BEFORE }));
    expect(verdict).toMatchObject({ accepted: false, problems: [expect.stringMatching(/^the tests gave no result: the tests wrote no JUnit report/)] });
    expect(await readFile(join(folders.workspace, "src", "discount.test.js"), "utf8").catch(() => "gone")).toBe("gone");
  });

  it("refuses a commit that cannot be applied, such as one through a link", async () => {
    await symlink(base, join(folders.workspace, "src", "elsewhere"), "junction");
    const { deps, calls } = fakeRuntime(0, report());
    const through = { message: RED.message, files: [{ path: "src/elsewhere/x.test.js", mode: "100644" as const, content: "x\n" }] };
    expect(await verifyPhase(deps, request("red", through))).toMatchObject({
      accepted: false,
      problems: ["src/elsewhere is a link in the workspace: Greenwright writes nothing through a link"],
    });
    expect(calls).toEqual([]);
  });

  it("gives the builder the end of the test output with a refused run, so it can see why", async () => {
    const printed = " FAIL  src/discount.test.js\nSyntaxError: The requested module './cart.js' does not provide an export named 'discount'\n";
    const { deps } = fakeRuntime(1, report(), printed);
    const verdict = await verifyPhase(deps, request("red", RED, { before: BEFORE }));

    expect(verdict.accepted).toBe(false);
    expect(verdict.feedback).toBe(
      [
        "The verifier refused the red commit:",
        "- no new test ran: the test runner did not find the cycle's test, or could not load its file (is it where this repository's test runner looks for tests?); the test output says more",
        "",
        "The end of the test output:",
        "FAIL  src/discount.test.js\nSyntaxError: The requested module './cart.js' does not provide an export named 'discount'",
      ].join("\n"),
    );
  });
});
