// The tests of a baseline (ADR-0016): the repository's own test command, run
// in the baseline sandbox. That sandbox has no network at all; the code and
// the installed dependencies are read-only (the dependencies at
// /workspace/node_modules, where Node.js looks for them); and an empty
// /outputs folder is its only writable mount, the one way a result gets out.
// With tdd.report: junit, the result is the JUnit report written there, which
// names each failing test (ADR-0008); with exit-code, the exit code alone.
import { randomBytes } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { cleanText, oneLine } from "@greenwright/agents";
import { readRegularFile } from "@greenwright/platform";
import { runSandbox, type RunProcess, type Runtime } from "@greenwright/sandbox";
import { MAX_JUNIT_LENGTH, parseJUnit, type JUnitTest } from "./junit.js";
import type { NodeProject } from "./node-project.js";
import type { OutputLine } from "@greenwright/core";
import { lineTeller } from "./stage-output.js";

/** What a test run needs: the runtime and the image. */
export interface TestRunDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  /** The pinned Node.js image, the same one the install used. */
  readonly image: string;
  /** The random part of the sandbox's name; tests give a fixed one. */
  readonly randomId?: () => string;
  /** Told what the sandbox does while it runs: each line, cleaned. */
  readonly onOutput?: (line: OutputLine) => void;
}

/** How the tests run, and how their results are read. */
export interface TestPlan {
  /** An argument list, run without a shell. */
  readonly command: readonly string[];
  readonly report: "junit" | "exit-code";
}

/** The settings of .greenwright/config.yml that decide the plan (a RepoConfig fits). */
export interface TestSettings {
  readonly commands?: { readonly test?: readonly string[] | undefined } | undefined;
  readonly tdd?: { readonly report?: "junit" | "exit-code" | undefined } | undefined;
}

/** What the tests said. */
export interface TestResults {
  /** True only when the exit code is 0 and, with a report, no test failed. */
  readonly passed: boolean;
  readonly exitCode: number;
  /** From the JUnit report; absent with tdd.report: exit-code. */
  readonly tests?: {
    readonly total: number;
    /** Tests that failed on an assertion or ended in an error. */
    readonly failingCount: number;
    /** The first of them by name, cleaned to plain text on one line. */
    readonly failing: readonly string[];
  };
}

/** The test results, or why the tests gave none. */
export type TestOutcome = { readonly ok: true; readonly value: TestResults } | { readonly ok: false; readonly error: string };

/** The results, and every test of the JUnit report (none with tdd.report: exit-code), for the verifier's checks. */
export interface SuiteRun {
  readonly results: TestResults;
  readonly report: readonly JUnitTest[] | undefined;
  /** The end of what the tests printed, as plain text: for the builder, when a commit is refused. */
  readonly output: string;
}

/** A suite's run, or why it gave no result. */
export type SuiteOutcome = { readonly ok: true; readonly value: SuiteRun } | { readonly ok: false; readonly error: string };

/** Where the JUnit report is written, inside the sandbox and in the outputs folder. */
const REPORT_IN_SANDBOX = "/outputs/junit.xml";
const REPORT_FILE = "junit.xml";

/**
 * The test run's environment: where common JUnit reporters write (jest-junit
 * and mocha-junit-reporter read these variables; GREENWRIGHT_JUNIT_FILE is for
 * a project's own script), a home and caches in /tmp, the only other writable
 * place, and no colours, prompts or update checks.
 */
const TEST_ENV: Readonly<Record<string, string>> = {
  GREENWRIGHT_JUNIT_FILE: REPORT_IN_SANDBOX,
  JEST_JUNIT_OUTPUT_FILE: REPORT_IN_SANDBOX,
  MOCHA_FILE: REPORT_IN_SANDBOX,
  HOME: "/tmp",
  XDG_CACHE_HOME: "/tmp/cache",
  NPM_CONFIG_CACHE: "/tmp/npm-cache",
  NPM_CONFIG_UPDATE_NOTIFIER: "false",
  NPM_CONFIG_OFFLINE: "true",
  CI: "true",
  NO_COLOR: "1",
  FORCE_COLOR: "0",
};

/** The longest a test run may take, for now; budgets.max_runtime_minutes bounds the whole issue. */
const TEST_TIMEOUT_MINUTES = 20;

/** Commands the test sandboxes do not have: Corepack would fetch them, and the sandboxes have no network. */
const UNAVAILABLE_TOOLS: readonly string[] = ["pnpm", "pnpx", "corepack"];

/** The most failing tests named; the rest are counted. */
const MAX_NAMED = 20;
/** The longest test name kept, after cleaning. */
const MAX_NAME_LENGTH = 200;

/**
 * How `project`'s tests run: the config's commands.test when it sets one;
 * otherwise package.json's "test" script, run by npm whatever the package
 * manager (npm is in every Node.js image, and pnpm would have to be fetched,
 * which the network-less sandbox cannot). JUnit is the default report.
 */
export function testPlan(
  project: NodeProject,
  settings: TestSettings | undefined,
): { readonly ok: true; readonly value: TestPlan } | { readonly ok: false; readonly error: string } {
  const report = settings?.tdd?.report ?? "junit";
  const configured = settings?.commands?.test;
  if (configured !== undefined && configured.length > 0) {
    // The test sandboxes have Node.js, npm, npx and Yarn 1 (the Node.js
    // image's own), and no network: a command that needs pnpm would only
    // fail with "not found" when the tests run, which reads like broken
    // tests. Said here instead, with what works.
    const tool = configured[0] ?? "";
    if (UNAVAILABLE_TOOLS.includes(tool)) {
      return {
        ok: false,
        error: `commands.test in .greenwright/config.yml starts with "${tool}", which the test sandbox does not have and, without a network, cannot fetch: run the installed tools with npm or npx instead, such as [npx, vitest, run] or [npm, test]`,
      };
    }
    return { ok: true, value: { command: [...configured], report } };
  }
  if (!project.hasTestScript) {
    return { ok: false, error: 'package.json has no "test" script and .greenwright/config.yml sets no commands.test, so there are no tests to run' };
  }
  return { ok: true, value: { command: ["npm", "test"], report } };
}

/**
 * Runs `plan` against the code in `folders.workspace` and the dependencies
 * installed in `folders.dependencies`, in the baseline sandbox.
 * `folders.outputs` must not exist yet: it is made here, empty, so nothing in
 * it comes from anywhere but this run. Errors are Greenwright's own words.
 * Never throws.
 */
export async function runTests(
  deps: TestRunDeps,
  folders: { readonly workspace: string; readonly dependencies: string; readonly outputs: string },
  plan: TestPlan,
): Promise<TestOutcome> {
  const ran = await runSuite(deps, folders, plan, "baseline");
  return ran.ok ? { ok: true, value: ran.value.results } : ran;
}

/**
 * Runs `plan` as runTests does, in the sandbox of `profile`: the baseline's,
 * or the verifier's, which is the same (no network, the code and the
 * dependencies read-only, only /outputs writable) under its own name. Hands
 * back every test of the report as well, for the verifier's checks.
 * Never throws.
 */
export async function runSuite(
  deps: TestRunDeps,
  folders: { readonly workspace: string; readonly dependencies: string; readonly outputs: string },
  plan: TestPlan,
  profile: "baseline" | "verifier",
): Promise<SuiteOutcome> {
  const installed = join(folders.dependencies, "node_modules");
  const prepared = await prepareFolders(folders.workspace, installed, folders.outputs);
  if (prepared !== undefined) {
    return { ok: false, error: prepared };
  }

  const randomId = deps.randomId ?? (() => randomBytes(4).toString("hex"));
  const outcome = await runSandbox(
    deps.runtime,
    {
      profile,
      name: `greenwright-${profile}-${randomId()}`,
      image: deps.image,
      command: [...plan.command],
      env: TEST_ENV,
      workspace: folders.workspace,
      dependencies: installed,
      outputs: folders.outputs,
    },
    deps.run,
    { timeoutMs: TEST_TIMEOUT_MINUTES * 60_000, ...lineTeller(deps.onOutput) },
  );
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  if (outcome.value.timedOut || outcome.value.exitCode === null) {
    return { ok: false, error: `the tests took longer than ${TEST_TIMEOUT_MINUTES} minutes` };
  }
  const exitCode = outcome.value.exitCode;
  const output = printedEnd(outcome.value.stdout, outcome.value.stderr);
  if (plan.report === "exit-code") {
    return { ok: true, value: { results: { passed: exitCode === 0, exitCode }, report: undefined, output } };
  }

  const text = await readReport(join(folders.outputs, REPORT_FILE), exitCode);
  if (!text.ok) {
    return text;
  }
  const report = parseJUnit(text.value);
  if (!report.ok) {
    return { ok: false, error: `the JUnit report cannot be read: ${report.error}` };
  }
  const failing = report.value.tests.filter((test) => test.outcome === "failed" || test.outcome === "errored");
  const results: TestResults = {
    passed: exitCode === 0 && failing.length === 0,
    exitCode,
    tests: {
      total: report.value.tests.length,
      failingCount: failing.length,
      // Names come from the repository's tests: cleaned to plain text, cut, and only the first few.
      failing: failing.slice(0, MAX_NAMED).map((test) => oneLine(test.name).slice(0, MAX_NAME_LENGTH)),
    },
  };
  return { ok: true, value: { results, report: report.value.tests, output } };
}

/** How much of what the tests printed is kept: the end, where test runners put the failures and errors. */
const MAX_OUTPUT_LENGTH = 4000;

/** Colour and cursor codes, as test runners print them for a terminal. */
const TERMINAL_CODES = /\u001B\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * The end of what the tests printed (standard output, then standard error)
 * as plain text: terminal codes and other control characters out, line
 * breaks as "\n". It comes from the repository's code and the builder's, so
 * it is data for the builder's next attempt, never shown on GitHub.
 */
function printedEnd(stdout: string, stderr: string): string {
  const parts = [stdout, stderr].map((part) => cleanText(part.replace(TERMINAL_CODES, "")).trim()).filter((part) => part !== "");
  const text = parts.join("\n");
  return text.slice(-MAX_OUTPUT_LENGTH);
}

/**
 * Makes the folders the mounts need, or says why not. The dependencies are
 * mounted inside the read-only workspace, so the folder they are mounted on
 * must exist there already: an empty node_modules, made here. One the
 * repository brings is used if it is a real folder (the mount covers it), and
 * refused if it is anything else, above all a link, which could point
 * anywhere on the host.
 */
async function prepareFolders(workspace: string, installed: string, outputs: string): Promise<string | undefined> {
  for (const [folder, what] of [
    [join(workspace, "node_modules"), "node_modules in the repository"],
    [installed, "node_modules in the dependencies folder"],
  ] as const) {
    const kind = await kindOf(folder);
    if (kind === "missing") {
      try {
        await mkdir(folder);
      } catch (error) {
        return `could not make ${what}: ${error instanceof Error ? error.message : String(error)}`;
      }
    } else if (kind !== "directory") {
      return `${what} is not a folder`;
    }
  }
  try {
    // Not recursive: an outputs folder that is already there fails here.
    await mkdir(outputs);
  } catch (error) {
    return `could not make the outputs folder: ${error instanceof Error ? error.message : String(error)}`;
  }
  return undefined;
}

/** What is at `path`, without following a link. */
async function kindOf(path: string): Promise<"missing" | "directory" | "other"> {
  try {
    return (await lstat(path)).isDirectory() ? "directory" : "other";
  } catch {
    return "missing";
  }
}

/**
 * The text of the report the tests wrote: only a regular file, read without
 * following a link (to a file of the host's) and checked on what was opened
 * (readRegularFile), so nothing can be swapped in between.
 */
async function readReport(
  path: string,
  exitCode: number,
): Promise<{ readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string }> {
  // A character takes at most four bytes in UTF-8, so a file of more than four
  // times the limit is surely too long; parseJUnit checks the exact length.
  const read = await readRegularFile(path, MAX_JUNIT_LENGTH * 4);
  switch (read.kind) {
    case "read":
      return { ok: true, value: read.text };
    case "missing":
      return {
        ok: false,
        error:
          `the tests wrote no JUnit report to ${REPORT_IN_SANDBOX} (exit code ${exitCode}). ` +
          "Set commands.test in .greenwright/config.yml to a command that writes one there, or set tdd.report: exit-code",
      };
    case "not-regular":
      return { ok: false, error: "the JUnit report in /outputs is not a regular file" };
    case "too-large":
      return { ok: false, error: `the JUnit report cannot be read: it is larger than ${MAX_JUNIT_LENGTH} characters` };
    case "error":
      return { ok: false, error: `the JUnit report cannot be read: ${read.message}` };
  }
}
