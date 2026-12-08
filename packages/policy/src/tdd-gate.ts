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
}

/** Problems refuse the commit; notes go to the builder and the reviewers. For red, `failing` names the cycle's new failing tests. */
export interface PhaseVerdict {
  readonly problems: readonly string[];
  readonly notes: readonly string[];
  readonly failing: readonly string[];
}

export function checkPhaseRun(phase: TddPhase, run: PhaseRun, context: PhaseRunContext): PhaseVerdict {
  return { problems: [], notes: [], failing: [] };
}
