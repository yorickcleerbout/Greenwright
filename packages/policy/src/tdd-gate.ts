// The TDD gate (Section 6.1, ADR-0008, ADR-0011): what each phase of a
// red-green-refactor cycle may change, and what its test run must show. The
// verifier applies these to every commit manifest before it is pushed. Pure:
// no I/O, never throws.
import { matchesGlob } from "./glob.js";
import type { Manifest } from "./manifest.js";

/** A phase of a cycle. */
export type TddPhase = "red" | "green" | "refactor";

/** Which files are tests, and how many production lines a red commit may add as stubs. */
export interface TddRules {
  readonly testPaths: readonly string[];
  readonly maxStubLines: number;
}

/**
 * Test files unless the repository says otherwise (tdd.test_paths): the
 * names test runners look for in most ecosystems, in any folder.
 */
export const DEFAULT_TEST_PATHS: readonly string[] = ["*.test.*", "*.spec.*", "**/test/**", "**/tests/**", "**/__tests__/**"];

/** How many production lines a red commit may add as stubs, unless tdd.max_stub_lines says otherwise (ADR-0011). */
export const DEFAULT_MAX_STUB_LINES = 30;

/** Whether `path` is a test file, by the globs in `testPaths`. */
export function isTestPath(path: string, testPaths: readonly string[]): boolean {
  return testPaths.some((glob) => matchesGlob(path, glob));
}

/**
 * Every reason the files `manifest` changes break the rules of `phase`; none
 * means they may go on to the test run. `before` gives a file's content
 * before the commit (undefined for a new file).
 *
 * - red: at least one test changes; production code only gains lines (a
 *   declaration-only stub adds, it never changes what is there), no
 *   production file is deleted, and all production files together gain at
 *   most `maxStubLines` lines;
 * - green and refactor: no test changes, so the cycle's test cannot be made
 *   to pass by changing it.
 */
export function checkPhaseChanges(phase: TddPhase, manifest: Manifest, before: (path: string) => string | undefined, rules: TddRules): readonly string[] {
  const tests = manifest.files.filter((file) => isTestPath(file.path, rules.testPaths));
  if (phase !== "red") {
    return tests.map((file) => `${file.path} is a test file: a ${phase} commit may not change tests`);
  }

  const problems: string[] = [];
  if (tests.length === 0) {
    problems.push("a red commit must change a test file (tdd.test_paths), and this one changes none");
  }
  for (const file of tests) {
    if (!("deleted" in file)) {
      problems.push(...readsTests(file.path, before(file.path), file.content, rules.testPaths));
    }
  }
  let added = 0;
  for (const file of manifest.files) {
    if (isTestPath(file.path, rules.testPaths)) {
      continue;
    }
    if ("deleted" in file) {
      problems.push(`${file.path}: a red commit may not delete production code`);
      continue;
    }
    const old = linesOf(before(file.path) ?? "");
    const now = linesOf(file.content);
    if (!keepsInOrder(old, now)) {
      problems.push(`${file.path}: a red commit may only add lines to production code, and this one changes or removes some`);
      continue;
    }
    added += now.length - old.length;
  }
  if (added > rules.maxStubLines) {
    problems.push(`the red commit adds ${added} lines of production code, more than the ${rules.maxStubLines} stubs may have (tdd.max_stub_lines)`);
  }
  return problems;
}

/** A quoted text in a line of code. */
const QUOTED = /"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`/g;

/**
 * Problems for the lines a red commit adds to the test file `path` that name
 * a test file: a test that reads the tests (that an old test is gone, what a
 * test file says) can only be made to pass by changing tests, which no green
 * commit may do, so the build could never finish. Such a cycle is built by
 * changing the old test in the red commit itself. Imports are left alone: a
 * test may share helpers from another test file.
 */
function readsTests(path: string, old: string | undefined, now: string, testPaths: readonly string[]): string[] {
  const kept = new Set(linesOf(old ?? ""));
  const named = new Set<string>();
  for (const line of linesOf(now)) {
    if (kept.has(line) || /^\s*(?:import|export)\b/.test(line)) {
      continue;
    }
    for (const match of line.matchAll(QUOTED)) {
      const text = match[1] ?? match[2] ?? match[3] ?? "";
      const candidate = text.replace(/^(?:\.\.?\/)+/, "");
      if (candidate !== "" && !/\s/.test(candidate) && isTestPath(candidate, testPaths)) {
        named.add(text);
      }
    }
  }
  return [...named].map(
    (text) =>
      `${path}: a test may not read test files ("${text}"): when the spec replaces or removes an old test, change that test in this commit instead, and add no test that checks it`,
  );
}

/** The lines of a text; a final line break does not start another line. */
function linesOf(text: string): readonly string[] {
  if (text === "") {
    return [];
  }
  return text.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
}

/** Whether every line of `old` is still in `now`, in the same order: only lines were added. */
function keepsInOrder(old: readonly string[], now: readonly string[]): boolean {
  let next = 0;
  for (const line of now) {
    if (next < old.length && line === old[next]) {
      next += 1;
    }
  }
  return next === old.length;
}

/** A test of a run, as the verifier read it from the JUnit report. */
export interface TddTest {
  readonly name: string;
  readonly outcome: "passed" | "failed" | "errored" | "skipped";
  /** What a failed or errored test said. */
  readonly message?: string;
}

/** What a phase's test run showed: whether it passed, and its tests when there is a report (not with tdd.report: exit-code). */
export interface PhaseRun {
  readonly passed: boolean;
  readonly tests?: readonly TddTest[];
}

/** What the run is judged against. */
export interface PhaseRunContext {
  /** The tests of the last accepted run (the baseline, or the cycle before). */
  readonly before?: readonly TddTest[];
  /** Red: the plan's expected failure for the cycle's test. */
  readonly expectedFailure?: string;
  /** Green: the tests the cycle's red commit made fail, which must now pass. */
  readonly cycleTests?: readonly string[];
  /** Red: whether the commit changes only tests (tdd.test_paths), and no production code. */
  readonly testOnly?: boolean;
  /** Red, for a commit that changes a cycle's tests after its red one: the cycle's tests, which must still fail. */
  readonly keepFailing?: readonly string[];
}

/** Problems refuse the commit; notes go to the builder and the reviewers. For red, `failing` names the cycle's new failing tests. */
export interface PhaseVerdict {
  readonly problems: readonly string[];
  readonly notes: readonly string[];
  readonly failing: readonly string[];
  /** Red: new tests that pass without a change to production code (none when the commit only removed or rewrote old tests); the cycle then needs no green commit. Only then. */
  readonly covered?: readonly string[];
}

/**
 * Whether a phase's test run shows what the phase must show (Section 6.1).
 *
 * - red: the cycle's test fails, on an assertion (a JUnit <failure>), not on
 *   an error such as a missing function; and every test that passed before
 *   still passes, unless the commit changes only tests: then an old test
 *   that fails now expects something new, which green must make pass, and
 *   the reviewers are told. A commit that changes only tests, whose new test passes,
 *   is accepted as `covered`: the behaviour is already there. Whether the failure looks like the plan's expected failure
 *   is a note for the builder and the reviewers, not a refusal: the plan's
 *   words are a model's description, not a pattern.
 * - green and refactor: every test passes, and for green, the tests the red
 *   commit made fail are still there and pass.
 * - every phase: each test that passed before still runs, and is not skipped.
 *
 * Without a report (tdd.report: exit-code), only "fails" or "passes" can be
 * checked, and the note says so.
 */
export function checkPhaseRun(phase: TddPhase, run: PhaseRun, context: PhaseRunContext): PhaseVerdict {
  const problems: string[] = [];
  const notes: string[] = [];
  const tests = run.tests;

  if (tests === undefined) {
    if (phase === "red") {
      if (run.passed) problems.push("the tests pass: the cycle's test must fail before the change is made");
      notes.push("with tdd.report: exit-code, the verifier cannot tell which test failed, or an assertion failure from an error");
    } else if (!run.passed) {
      problems.push("the tests do not pass");
    }
    return { problems, notes, failing: [] };
  }

  // In every phase: a test that passed before still runs. A commit cannot
  // change a test file outside red, but it can change what decides which
  // tests run (a test config, the test script in package.json); a run that
  // passes because tests no longer run proves nothing. A red commit that
  // changes only tests is the exception for a test that is gone: changing
  // nothing but tests, it can only have renamed or removed it, which is how a
  // spec that changes behaviour often replaces an old test (one called "…
  // throws RangeError" now says "… takes 20% off"). Skipping one is never
  // needed for that, and stays refused.
  const renamable = phase === "red" && context.testOnly === true;
  for (const stopped of stoppedTests(tests, context.before)) {
    if (renamable && stopped.gone) {
      notes.push(
        `${stopped.name} passed before this commit and is not in the run any more: the commit changes only tests, so it renamed or removed that test, which the approved spec must call for`,
      );
    } else {
      problems.push(stopped.problem);
    }
  }

  if (phase !== "red") {
    for (const test of tests) {
      if (test.outcome === "failed" || test.outcome === "errored") {
        problems.push(test.message === undefined ? `${test.name} fails` : `${test.name} fails: "${test.message}"`);
      }
    }
    if (phase === "green") {
      for (const name of context.cycleTests ?? []) {
        const found = tests.find((test) => test.name === name);
        if (found === undefined) problems.push(`the cycle's test ${name} is not in the run any more`);
        // A failing one is named above already; a skipped one proves nothing.
        else if (found.outcome === "skipped") problems.push(`the cycle's test ${name} is skipped`);
      }
    }
    // An exit code that says "failed" with a report that names no failure is still a failure.
    if (problems.length === 0 && !run.passed) problems.push("the tests do not pass");
    return { problems, notes, failing: [] };
  }

  const passedBefore = new Set((context.before ?? []).filter((test) => test.outcome === "passed").map((test) => test.name));
  const failing: TddTest[] = [];
  for (const test of tests) {
    if (test.outcome === "errored") {
      const said = test.message === undefined ? "" : ` ("${test.message}")`;
      problems.push(`${test.name} ends in an error, not an assertion failure${said}: add a declaration-only stub so it fails on its assertion`);
    } else if (test.outcome === "failed") {
      if (passedBefore.has(test.name) && context.testOnly !== true) {
        problems.push(
          `${test.name} passed before this commit and fails now: a red commit may not break existing tests (when the approved spec changes what that test expects, change it in a commit that changes only tests)`,
        );
      } else {
        // A commit that changes only tests cannot have broken the code under
        // test: what the old test expects changed. That is how a spec that
        // changes existing behaviour is built test first (the old test now
        // states the new behaviour, and green must make it pass), and it is
        // what reviewers most need to see, so it is always noted.
        if (passedBefore.has(test.name)) {
          notes.push(
            `${test.name} passed before this commit and fails now: the commit changes only tests, so what that test expects changed, which the approved spec must call for`,
          );
        }
        failing.push(test);
      }
    }
  }
  // A commit that changes a cycle's tests after its red one: those tests
  // still fail. Changing a test is how a spec that changes behaviour is
  // built, never how a test is made to pass.
  for (const name of context.keepFailing ?? []) {
    const outcome = tests.find((test) => test.name === name)?.outcome;
    if (outcome === "failed" || outcome === "errored") continue;
    const now = outcome === undefined ? "is not in the run" : outcome === "skipped" ? "is skipped" : "passes";
    problems.push(`the cycle's test ${name} ${now} after this commit, which changes only tests: a test is made to pass by production code, not by changing it`);
  }
  // A new test that passes in a run that passes, in a commit that changes
  // only tests: the behaviour is already there (an earlier cycle's green
  // commit often does more than its own test asks). The test stays, as
  // proof; the cycle needs no green commit; the reviewers are told.
  const known = new Set((context.before ?? []).map((test) => test.name));
  const covered = context.before === undefined ? [] : tests.filter((test) => test.outcome === "passed" && !known.has(test.name)).map((test) => test.name);
  if (failing.length === 0 && problems.length === 0 && run.passed && context.testOnly === true && covered.length > 0) {
    const named = covered.join(", ");
    notes.push(
      `the new test${covered.length === 1 ? "" : "s"} ${named} pass${covered.length === 1 ? "es" : ""} without a change to production code: the behaviour is already there, so this cycle needs no green commit`,
    );
    return { problems, notes, failing: [], covered };
  }
  // A commit that changes only tests, after which every test passes and none
  // is new: it removed old tests, or rewrote them under their own names (a
  // spec that replaces an old test asks for that, and sometimes a whole
  // cycle of the plan is that). It cannot have changed what the code does,
  // so there is nothing for a green commit to make pass. The notes above
  // name any removed test, for the reviewers.
  if (failing.length === 0 && problems.length === 0 && run.passed && context.testOnly === true && context.before !== undefined) {
    notes.push("the commit changes only tests and every test passes: this cycle needs no green commit");
    return { problems, notes, failing: [], covered: [] };
  }
  // Nothing failed on an assertion, and nothing above says why: tell the
  // builder what the run shows, so its next attempt can do something about it.
  if (failing.length === 0 && problems.length === 0) {
    problems.push(whyNothingFails(run.passed, tests, context.before));
  }
  if (problems.length === 0 && context.expectedFailure !== undefined) {
    const note = compareFailure(failing, context.expectedFailure);
    if (note !== undefined) notes.push(note);
  }
  return { problems, notes, failing: failing.map((test) => test.name) };
}

/** The tests that passed in `before` and are not in `tests` any more (`gone`), or skipped now, each with the problem it is. */
function stoppedTests(
  tests: readonly TddTest[],
  before: readonly TddTest[] | undefined,
): { readonly name: string; readonly gone: boolean; readonly problem: string }[] {
  const now = new Map(tests.map((test) => [test.name, test.outcome]));
  return (before ?? [])
    .filter((test) => test.outcome === "passed")
    .flatMap((test): { readonly name: string; readonly gone: boolean; readonly problem: string }[] => {
      const outcome = now.get(test.name);
      if (outcome === undefined) {
        return [
          {
            name: test.name,
            gone: true,
            problem: `${test.name} passed before this commit and is not in the run any more: a commit may not stop a test from running`,
          },
        ];
      }
      if (outcome === "skipped") {
        return [
          { name: test.name, gone: false, problem: `${test.name} passed before this commit and is skipped now: a commit may not stop a test from running` },
        ];
      }
      return [];
    });
}

/**
 * A note when no new failure looks like `expected`: when one says every
 * number and quoted text the expected failure names ("45" and "50" in "total
 * equals 45.00 but was 50.00"). An expected failure that names none cannot be
 * compared, and gets no note.
 */
function compareFailure(failing: readonly TddTest[], expected: string): string | undefined {
  const salient = [...expected.matchAll(/"([^"]+)"|'([^']+)'|(\d+(?:\.\d+)?)/g)].map((match) => match[1] ?? match[2] ?? normalNumber(match[3] ?? ""));
  if (salient.length === 0) {
    return undefined;
  }
  const said = failing.map((test) => test.message).filter((message): message is string => message !== undefined);
  if (said.length === 0) {
    return "the failure's message is not in the report, so it was not compared with the expected failure";
  }
  const agrees = said.some((message) => {
    const numbers = new Set([...message.matchAll(/\d+(?:\.\d+)?/g)].map((match) => normalNumber(match[0])));
    return salient.every((token) => numbers.has(token) || message.includes(token));
  });
  return agrees ? undefined : `the new test fails with "${said[0] ?? ""}", which does not look like the expected failure "${expected}"`;
}

/** A number as text without meaningless zeros, so "45.00" and "45" are the same. */
function normalNumber(text: string): string {
  return text === "" ? "" : String(Number(text));
}

/**
 * Why a red run shows no failing test: the cycle's test did not run (not
 * found, or its file did not load), or the run failed without any test
 * failing (a file that did not load, in a runner that reports it as no test
 * at all), or the new test simply passes.
 */
function whyNothingFails(passed: boolean, tests: readonly TddTest[], before: readonly TddTest[] | undefined): string {
  const known = new Set((before ?? []).map((test) => test.name));
  const anyNew = before === undefined || tests.some((test) => !known.has(test.name));
  if (!anyNew) {
    return "no new test ran: the test runner did not find the cycle's test, or could not load its file (is it where this repository's test runner looks for tests?); the test output says more";
  }
  if (!passed) {
    return "no test fails on an assertion, but the run failed: a test file probably did not load (an import, syntax or type error); the test output says why";
  }
  return "no test fails: the new test passes already, and this commit changes production code too; a red commit's stubs may not make its test pass (when the behaviour is already there, change only tests)";
}
