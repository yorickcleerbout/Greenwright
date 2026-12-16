// The verifier (Section 6.1, ADR-0008): every commit manifest the builder
// makes is applied to the run's workspace and checked before it can be
// pushed. First what it changes (the TDD gate's rules for its phase), then
// the whole suite in a fresh verifier sandbox (no network, the code
// read-only, results only through /outputs), then what the run shows. A
// refused commit is undone, and the builder gets the reasons as feedback.
import {
  checkPhaseChanges,
  checkPhaseRun,
  isTestPath,
  type Manifest,
  type PhaseRunContext,
  type TddPhase,
  type TddRules,
  type TddTest,
} from "@greenwright/policy";
import { applyManifest } from "./apply-manifest.js";
import { runSuite, type TestPlan, type TestRunDeps } from "./tests.js";

/** One commit to verify, and what it is judged against. */
export interface VerifyRequest {
  readonly phase: TddPhase;
  readonly manifest: Manifest;
  /** The run's workspace and dependencies, and a new outputs folder for this attempt (it must not exist yet). */
  readonly folders: { readonly workspace: string; readonly dependencies: string; readonly outputs: string };
  readonly plan: TestPlan;
  readonly rules: TddRules;
  readonly context: PhaseRunContext;
}

/** The verifier's verdict. */
export interface Verdict {
  /** Accepted: the commit stays applied to the workspace, ready to push. Refused: it was undone. */
  readonly accepted: boolean;
  readonly problems: readonly string[];
  /** For the builder and the reviewers, whatever the verdict. */
  readonly notes: readonly string[];
  /** Red: the cycle's new failing tests, which green must make pass. */
  readonly failing: readonly string[];
  /** Red: new tests that already pass, in a commit that changes only tests; the cycle needs no green commit. Only when there are some. */
  readonly covered?: readonly string[];
  /** The tests of the run, when there was one with a report: the next phase's "before". */
  readonly tests: readonly TddTest[] | undefined;
  /** For the builder's next attempt: the problems and notes as plain text; empty when there is nothing to say. */
  readonly feedback: string;
}

/**
 * Verifies `request.manifest` for its phase. Never throws: every problem,
 * including tests that give no result, is a refusal the builder can act on,
 * with the reasons in Greenwright's own words (test names and messages come
 * from the repository's tests, cleaned to one line each).
 */
export async function verifyPhase(deps: TestRunDeps, request: VerifyRequest): Promise<Verdict> {
  const refuse = (problems: readonly string[], notes: readonly string[] = [], tests?: readonly TddTest[], output = ""): Verdict => ({
    accepted: false,
    problems,
    notes,
    failing: [],
    tests,
    feedback: feedbackFor(request.phase, problems, notes, output),
  });

  // 1. Onto the workspace: through no link, onto nothing but plain files.
  const applied = await applyManifest(request.folders.workspace, request.manifest);
  if (!applied.ok) {
    return refuse([applied.error]);
  }

  // 2. What the commit changes, by the phase's rules: no test run is needed to refuse these.
  const changes = checkPhaseChanges(request.phase, request.manifest, (path) => applied.value.before.get(path), request.rules);
  if (changes.length > 0) {
    await applied.value.undo();
    return refuse(changes);
  }

  // 3. The whole suite, in a fresh verifier sandbox.
  const ran = await runSuite(deps, request.folders, request.plan, "verifier");
  if (!ran.ok) {
    await applied.value.undo();
    return refuse([`the tests gave no result: ${ran.error}`]);
  }
  const tests = ran.value.report;
  // Whether the commit changes only tests: then a new test that passes means the behaviour is already there.
  const testOnly = request.manifest.files.every((file) => isTestPath(file.path, request.rules.testPaths));
  const verdict = checkPhaseRun(
    request.phase,
    { passed: ran.value.results.passed, ...(tests === undefined ? {} : { tests }) },
    { ...request.context, testOnly },
  );
  if (verdict.problems.length > 0) {
    await applied.value.undo();
    return refuse(verdict.problems, verdict.notes, tests, ran.value.output);
  }
  return {
    accepted: true,
    problems: [],
    notes: verdict.notes,
    failing: verdict.failing,
    ...(verdict.covered === undefined ? {} : { covered: verdict.covered }),
    tests,
    feedback: "",
  };
}

/**
 * The feedback for the builder's next attempt: why the commit was refused,
 * what was noted, and, after a test run, the end of what the tests printed
 * (the verifier's real output, Section 6.1), which names the error a report
 * may not: a file that did not load, a module that is not there.
 */
function feedbackFor(phase: TddPhase, problems: readonly string[], notes: readonly string[], output: string): string {
  const reasons = [`The verifier refused the ${phase} commit:`, ...problems.map((problem) => `- ${problem}`), ...notes.map((note) => `- Note: ${note}`)];
  return output === "" ? reasons.join("\n") : [...reasons, "", "The end of the test output:", output].join("\n");
}
