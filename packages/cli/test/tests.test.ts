import { existsSync } from "node:fs";
import { lstat, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CAN_SYMLINK_FILES } from "@greenwright/platform/testing";
import { hostPathFrom, runtimePath, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runSuite, runTests, testPlan, type TestPlan } from "../src/tests.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const NPM = { manager: "npm" as const, files: ["package.json", "package-lock.json"], hasTestScript: true };
const JUNIT: TestPlan = { command: ["npm", "test"], report: "junit" };
const EXIT_CODE: TestPlan = { command: ["npm", "test"], report: "exit-code" };

/** A report with one passing test, and whatever `more` adds. */
const report = (more = "") =>
  `<?xml version="1.0"?>\n<testsuites><testsuite name="cart"><testcase classname="cart.test.ts" name="adds an item"/>${more}</testsuite></testsuites>\n`;

let root: string;
let folders: { workspace: string; dependencies: string; outputs: string };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "greenwright-tests-"));
  folders = { workspace: join(root, "workspace"), dependencies: join(root, "deps"), outputs: join(root, "outputs") };
  await mkdir(folders.workspace);
  await mkdir(join(folders.dependencies, "node_modules"), { recursive: true });
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/**
 * A fake runtime whose test run ends with `exitCode` (or times out), after
 * writing `files` into the folder mounted at /outputs, as a real test run
 * would. Records the arguments it was given.
 */
function fakeRuntime(run: { exitCode?: number; timedOut?: boolean; files?: Record<string, string>; stdout?: string; stderr?: string } = {}) {
  const calls: (readonly string[])[] = [];
  const fake: RunProcess = async (_command, args) => {
    calls.push(args);
    if (args[0] === "run") {
      const outputs = args.find((arg) => arg.endsWith(",target=/outputs"));
      const source = outputs === undefined ? undefined : /source=([^,]+)/.exec(outputs)?.[1];
      for (const [name, content] of Object.entries(run.files ?? {})) {
        if (source !== undefined) await writeFile(join(hostPathFrom(source, process.platform), name), content);
      }
    }
    const answer: ProcessOutcome = {
      ok: true,
      value: {
        exitCode: run.timedOut === true ? null : (run.exitCode ?? 0),
        stdout: run.stdout ?? "",
        stderr: run.stderr ?? "",
        timedOut: run.timedOut ?? false,
        truncated: false,
      },
    };
    return answer;
  };
  // The runtime of this system, so folders are shared as they would be here (on Windows, under /mnt).
  const runtime = { command: "podman" as const, platform: process.platform };
  return { deps: { run: fake, runtime, image: NODE, randomId: () => "00000001" }, calls };
}

/** `path` as the runtime of this system sees it. */
function shared(path: string): string {
  const translated = runtimePath(path, process.platform);
  return translated.ok ? translated.value : "?";
}

describe("testPlan", () => {
  it("runs the repository config's command, as given", () => {
    expect(testPlan(NPM, { commands: { test: ["npx", "vitest", "run"] }, tdd: { report: "exit-code" } })).toEqual({
      ok: true,
      value: { command: ["npx", "vitest", "run"], report: "exit-code" },
    });
  });

  it.each(["npm", "pnpm", "yarn"] as const)("otherwise runs the test script with npm, which is in every Node.js image, for %s too", (manager) => {
    expect(testPlan({ ...NPM, manager }, undefined)).toEqual({ ok: true, value: { command: ["npm", "test"], report: "junit" } });
  });

  it.each(["pnpm", "pnpx", "corepack"])(
    "refuses a command that starts with %s, which the test sandbox does not have and cannot fetch, and says what works",
    (tool) => {
      expect(testPlan({ ...NPM, manager: "pnpm" }, { commands: { test: [tool, "exec", "vitest", "run"] } })).toEqual({
        ok: false,
        error: `commands.test in .greenwright/config.yml starts with "${tool}", which the test sandbox does not have and, without a network, cannot fetch: run the installed tools with npm or npx instead, such as [npx, vitest, run] or [npm, test]`,
      });
    },
  );

  it("says so when there is nothing to run", () => {
    expect(testPlan({ ...NPM, hasTestScript: false }, { tdd: { report: "junit" } })).toEqual({
      ok: false,
      error: 'package.json has no "test" script and .greenwright/config.yml sets no commands.test, so there are no tests to run',
    });
  });
});

describe("runTests", () => {
  it("runs the tests in the baseline sandbox: no network, the code and dependencies read-only, results only through /outputs", async () => {
    const { deps, calls } = fakeRuntime({ files: { "junit.xml": report() } });
    await runTests(deps, folders, JUNIT);

    const args = calls[0] ?? [];
    expect(args.join(" ")).toContain("--name greenwright-baseline-00000001");
    expect(args.join(" ")).toContain("--network none");
    expect(args.filter((_arg, index) => args[index - 1] === "--mount")).toEqual([
      `type=bind,source=${shared(folders.workspace)},target=/workspace,readonly`,
      `type=bind,source=${shared(join(folders.dependencies, "node_modules"))},target=/workspace/node_modules,readonly`,
      `type=bind,source=${shared(folders.outputs)},target=/outputs`,
    ]);
    expect(args.slice(-3)).toEqual([NODE, "npm", "test"]);
  });

  it("tells common JUnit reporters where to write, and keeps every cache in /tmp", async () => {
    const { deps, calls } = fakeRuntime({ files: { "junit.xml": report() } });
    await runTests(deps, folders, JUNIT);
    const args = calls[0] ?? [];
    const env = args.filter((_arg, index) => args[index - 1] === "--env");
    expect(env).toEqual(
      expect.arrayContaining([
        "GREENWRIGHT_JUNIT_FILE=/outputs/junit.xml",
        "JEST_JUNIT_OUTPUT_FILE=/outputs/junit.xml",
        "MOCHA_FILE=/outputs/junit.xml",
        "HOME=/tmp",
        "NPM_CONFIG_CACHE=/tmp/npm-cache",
        "CI=true",
      ]),
    );
  });

  it("makes the folders the mounts need: node_modules in the code, and in the dependencies when nothing was installed", async () => {
    await rm(join(folders.dependencies, "node_modules"), { recursive: true });
    const { deps } = fakeRuntime({ files: { "junit.xml": report() } });
    await runTests(deps, folders, JUNIT);
    for (const folder of [join(folders.workspace, "node_modules"), join(folders.dependencies, "node_modules")]) {
      expect(existsSync(folder) && (await lstat(folder)).isDirectory()).toBe(true);
    }
  });

  it("is green when the report has no failures and the exit code is 0", async () => {
    const { deps } = fakeRuntime({ files: { "junit.xml": report('<testcase name="totals"/><testcase name="later"><skipped/></testcase>') } });
    expect(await runTests(deps, folders, JUNIT)).toEqual({ ok: true, value: { passed: true, exitCode: 0, tests: { total: 3, failingCount: 0, failing: [] } } });
  });

  it("is red and names the failing tests, cleaned, assertion failures and errors alike", async () => {
    // A colour code as a test runner might leave it in a name: the raw escape character.
    const more = '<testcase classname="cart.test.ts" name="totals\u001B[31m"><failure/></testcase><testcase name="ships"><error/></testcase>';
    const { deps } = fakeRuntime({ exitCode: 1, files: { "junit.xml": report(more) } });
    expect(await runTests(deps, folders, JUNIT)).toEqual({
      ok: true,
      value: { passed: false, exitCode: 1, tests: { total: 3, failingCount: 2, failing: ["cart.test.ts › totals[31m", "ships"] } },
    });
  });

  it("is red when the exit code says so, even if the report shows no failure", async () => {
    const { deps } = fakeRuntime({ exitCode: 2, files: { "junit.xml": report() } });
    expect(await runTests(deps, folders, JUNIT)).toEqual({
      ok: true,
      value: { passed: false, exitCode: 2, tests: { total: 1, failingCount: 0, failing: [] } },
    });
  });

  it("names at most 20 failing tests, and counts them all", async () => {
    const many = Array.from({ length: 25 }, (_value, index) => `<testcase name="t${index}"><failure/></testcase>`).join("");
    const { deps } = fakeRuntime({ exitCode: 1, files: { "junit.xml": report(many) } });
    const result = await runTests(deps, folders, JUNIT);
    expect(result.ok && result.value.tests).toEqual({ total: 26, failingCount: 25, failing: Array.from({ length: 20 }, (_value, index) => `t${index}`) });
  });

  it.each([
    [0, "green", true],
    [1, "red", false],
  ] as const)("decides on the exit code alone with tdd.report: exit-code: %s is %s, and reads no report", async (exitCode, _colour, passed) => {
    const { deps } = fakeRuntime({ exitCode, files: { "junit.xml": "not even XML" } });
    expect(await runTests(deps, folders, EXIT_CODE)).toEqual({ ok: true, value: { passed, exitCode } });
  });

  describe("reports what keeps the tests from giving a result", () => {
    it("no JUnit report, with how to get one", async () => {
      const { deps } = fakeRuntime({ exitCode: 0 });
      expect(await runTests(deps, folders, JUNIT)).toEqual({
        ok: false,
        error: expect.stringContaining("the tests wrote no JUnit report to /outputs/junit.xml (exit code 0)"),
      });
    });

    it("a report that cannot be read", async () => {
      const { deps } = fakeRuntime({ files: { "junit.xml": "<html></html>" } });
      expect(await runTests(deps, folders, JUNIT)).toEqual({
        ok: false,
        error: expect.stringContaining("the JUnit report cannot be read: the file is not a JUnit report"),
      });
    });

    it("tests that take too long", async () => {
      const { deps } = fakeRuntime({ timedOut: true });
      expect(await runTests(deps, folders, JUNIT)).toEqual({ ok: false, error: "the tests took longer than 20 minutes" });
    });

    it("node_modules in the repository that is not a folder", async () => {
      await writeFile(join(folders.workspace, "node_modules"), "a file");
      const { deps, calls } = fakeRuntime();
      expect(await runTests(deps, folders, JUNIT)).toEqual({ ok: false, error: "node_modules in the repository is not a folder" });
      expect(calls).toEqual([]);
    });

    it("node_modules in the repository that is a link, which could point anywhere", async () => {
      // A junction on Windows, which needs no special rights; a symbolic link elsewhere.
      await symlink(tmpdir(), join(folders.workspace, "node_modules"), "junction");
      const { deps, calls } = fakeRuntime();
      expect(await runTests(deps, folders, JUNIT)).toEqual({ ok: false, error: "node_modules in the repository is not a folder" });
      expect(calls).toEqual([]);
    });

    it("an outputs folder that already exists, since its contents could not be trusted", async () => {
      await mkdir(folders.outputs);
      const { deps, calls } = fakeRuntime();
      expect(await runTests(deps, folders, JUNIT)).toEqual({ ok: false, error: expect.stringContaining("could not make the outputs folder") });
      expect(calls).toEqual([]);
    });

    it.runIf(CAN_SYMLINK_FILES)("a report that is a link, which is never followed to the file it points to", async () => {
      const secret = join(root, "secret.xml");
      await writeFile(secret, report());
      const { deps } = fakeRuntime({ exitCode: 0 });
      const wrapped: RunProcess = async (command, args, options) => {
        const answer = await deps.run(command, args, options);
        await symlink(secret, join(folders.outputs, "junit.xml"));
        return answer;
      };
      expect(await runTests({ ...deps, run: wrapped }, folders, JUNIT)).toEqual({ ok: false, error: "the JUnit report in /outputs is not a regular file" });
      expect(existsSync(secret)).toBe(true);
    });
  });
});

describe("runSuite", () => {
  it("runs the tests in the sandbox it is given, the verifier's like the baseline's: no network, results only through /outputs", async () => {
    const { deps, calls } = fakeRuntime({ files: { "junit.xml": report() } });
    expect(await runSuite(deps, folders, JUNIT, "verifier")).toMatchObject({ ok: true, value: { results: { passed: true } } });

    const args = calls[0] ?? [];
    expect(args.join(" ")).toContain("--name greenwright-verifier-00000001");
    expect(args.join(" ")).toContain("--network none");
    expect(args.filter((_arg, index) => args[index - 1] === "--mount")).toEqual([
      `type=bind,source=${shared(folders.workspace)},target=/workspace,readonly`,
      `type=bind,source=${shared(join(folders.dependencies, "node_modules"))},target=/workspace/node_modules,readonly`,
      `type=bind,source=${shared(folders.outputs)},target=/outputs`,
    ]);
  });

  it("hands back every test of the report, with what a failing test said", async () => {
    const more = '<testcase classname="discount.test.ts" name="SAVE10"><failure type="AssertionError" message="expected 50 to be 45"/></testcase>';
    const { deps } = fakeRuntime({ exitCode: 1, files: { "junit.xml": report(more) } });
    expect(await runSuite(deps, folders, JUNIT, "verifier")).toMatchObject({
      ok: true,
      value: {
        results: { passed: false, exitCode: 1, tests: { total: 2, failingCount: 1, failing: ["discount.test.ts › SAVE10"] } },
        report: [
          { name: "cart.test.ts › adds an item", outcome: "passed" },
          { name: "discount.test.ts › SAVE10", outcome: "failed", message: "AssertionError: expected 50 to be 45" },
        ],
      },
    });
  });

  it("has no report to hand back with tdd.report: exit-code", async () => {
    const { deps } = fakeRuntime({ exitCode: 0 });
    expect(await runSuite(deps, folders, EXIT_CODE, "verifier")).toMatchObject({
      ok: true,
      value: { results: { passed: true, exitCode: 0 }, report: undefined },
    });
  });

  it("hands back the end of what the tests printed, as plain text without colour codes, for the builder", async () => {
    const stdout = `${"x".repeat(5000)}\n\u001B[31mFAIL\u001B[39m src/discount.test.ts\n`;
    const { deps } = fakeRuntime({
      exitCode: 1,
      files: { "junit.xml": report() },
      stdout,
      stderr: "SyntaxError: The requested module './cart.js' does not provide an export named 'discount'\n",
    });
    const ran = await runSuite(deps, folders, JUNIT, "verifier");
    const output = ran.ok ? ran.value.output : "";
    expect(output).toHaveLength(4000);
    expect(output.endsWith("FAIL src/discount.test.ts\nSyntaxError: The requested module './cart.js' does not provide an export named 'discount'")).toBe(true);
  });
});
