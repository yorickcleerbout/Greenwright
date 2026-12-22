// The real build agent (Sections 5.4 and 6.1): builds the approved spec test
// first, one red-green-refactor cycle per test of its plan, and opens the
// pull request.
//
// It works only from frozen inputs (ADR-0005): SPEC.md and PLAN.md read back
// from the spec comment and checked against the approved hash, and the base
// commit PLAN.md names, which the hash covers too. The issue thread is never
// read again. A clone of that commit is the run's workspace; the builder
// reads it, the verifier applies each commit to it and runs the tests, and
// each accepted commit is pushed to greenwright/issue-<n> through the Git
// Data API, so no git ever runs on what an agent wrote. A refused commit is
// tried again with the verifier's reasons, a few times; then the run fails.
//
// Any problem throws: the run fails with Greenwright's own reason. A retry
// carries on where an earlier attempt of the same spec stopped: the branch's
// commits carry run trailers naming the spec and each step (ADR-0007), so
// their files are written into the clone of the base, as plain files, and
// the build goes on from the next step. Any other branch on the issue's name
// is deleted, and the build starts from the base.
import { join } from "node:path";
import { oneLine, plainMarkdown, type BuildFinding, type BuildPhase, type PlannedTest } from "@greenwright/agents";
import { DEFAULT_MAX_FIX_ROUNDS } from "@greenwright/config";
import type { AgentIssue, Agents } from "@greenwright/core";
import type { CheckRunText, CommittedFile, IssueBranch, PublishedFinding } from "@greenwright/github";
import { DEFAULT_MAX_STUB_LINES, DEFAULT_TEST_PATHS, isTestPath, type Manifest, type TddTest } from "@greenwright/policy";
import { readApprovedSpec, valueOf, writeBranchFiles } from "./approved-build.js";
import { stoppable, type RunProcess, type Runtime } from "@greenwright/sandbox";
import { readConfig } from "./baseline-agent.js";
import { buildPhase } from "./builder.js";
import { installDependencies } from "./install.js";
import { detectNodeProject } from "./node-project.js";
import { lastPushedStep, pushedFixRounds, type PushedStep } from "./resume.js";
import { tddCheckRun } from "./review-publication.js";
import { printable } from "./terminal.js";
import { runSuite, testPlan } from "./tests.js";
import { verifyPhase } from "./verifier.js";
import { stageOutput, type StageDeps } from "./stage-output.js";
import { prepareWorkspace, type WorkspaceDeps } from "./workspace.js";

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** One accepted commit to push: on top of `parent`, in a run that started at `base`. */
export interface CommitToPush {
  readonly issue: number;
  readonly run: string;
  readonly step: string;
  readonly base: string;
  readonly parent: string;
  readonly manifest: Manifest;
}

/** The pull request to open or update. */
export interface PullToOpen {
  readonly issue: number;
  readonly run: string;
  readonly title: string;
  readonly body: string;
}

/** What the build agent needs: the sandboxes, the builder's model, and what it reads and writes on GitHub. */
export interface BuildAgentDeps extends StageDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  /** The user's home directory: run folders live in ~/.greenwright/runs. */
  readonly home: string;
  /** The pinned Node.js image, for the builder, the install and the tests. */
  readonly image: string;
  /** Sends the install's HTTPS through the egress proxy. */
  readonly egressEnv: Readonly<Record<string, string>>;
  /** The model the host config gives the builder. */
  readonly model: string;
  /** The protected paths of the merged limits, for the diff policy. */
  readonly protectedPaths: readonly string[];
  /** An installation token that can read the repository's contents, for the clone. */
  readonly readToken: () => Promise<Result<string>>;
  /** The text of the issue's spec comment (the App's own), if there is one. */
  readonly readSpecComment: (number: number) => Promise<Result<string | undefined>>;
  /** The issue's branch compared with the base, if an earlier build left one. */
  readonly readBranch: (number: number, base: string) => Promise<Result<IssueBranch | undefined>>;
  /** Files as a commit on the issue's branch has them, to carry a build on from there. */
  readonly readFiles: (commit: string, paths: readonly string[]) => Promise<Result<readonly CommittedFile[]>>;
  /** Deletes the issue's branch, if an earlier build left one. */
  readonly deleteBranch: (number: number) => Promise<Result<unknown>>;
  /** Pushes one accepted commit to the issue's branch (pushCommit). */
  readonly push: (commit: CommitToPush) => Promise<Result<{ readonly sha: string }>>;
  /** The blocking findings of the review check runs on a commit (readReviewFindings). */
  readonly readFindings: (headSha: string) => Promise<Result<readonly PublishedFinding[]>>;
  /** Publishes a check run (the build's "greenwright / tdd"). */
  readonly publishCheck: (check: CheckRunText) => Promise<Result<unknown>>;
  /** Opens the pull request from the issue's branch, or updates the open one. */
  readonly openPull: (pull: PullToOpen) => Promise<Result<{ readonly number: number; readonly url: string }>>;
  /** How many times a phase is tried before the run fails. */
  readonly maxAttempts?: number;
  /** Overrides for the clone; tests give a local repository. */
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

/** How many times a phase is tried, unless deps say otherwise: the first attempt and two with the verifier's reasons. */
const DEFAULT_ATTEMPTS = 3;

/** The phases of a cycle the build makes, in order (Section 6.1). */
const PHASES: readonly BuildPhase[] = ["red", "green", "refactor"];

/**
 * How many times a refactor is tried. A refactor is optional: the green code
 * already passes, so one refused twice is dropped rather than failing the
 * build, and costs at most two builder runs.
 */
const REFACTOR_ATTEMPTS = 2;

/** The build agent. */
export function createBuildAgent(deps: BuildAgentDeps): Agents["build"] {
  const maxAttempts = deps.maxAttempts ?? DEFAULT_ATTEMPTS;
  return async (issue: AgentIssue, specHash: string): Promise<void> => {
    const { say, onOutput } = stageOutput(deps, issue.number, "build");
    const access = issue.run;
    if (access === undefined) {
      throw new Error("the build agent needs a model run, and none was opened");
    }

    // 1. The frozen inputs: the approved SPEC.md and PLAN.md, and the base commit PLAN.md names.
    const { files, tests, base } = await readApprovedSpec(deps.readSpecComment, issue.number, specHash);

    // The run's id in every trailer and the pull request's marker: the spec's
    // short hash, so a retry knows the commits of an earlier attempt as its own.
    const run = specHash.slice(0, 12);

    // 2. The branch an earlier attempt left: carried on from when it is a build of this spec, deleted otherwise.
    const branch = valueOf(await deps.readBranch(issue.number, base));
    const last =
      branch !== undefined && branch.ahead && branch.complete
        ? lastPushedStep(
            branch.commits.map((commit) => commit.message),
            run,
            tests.length,
          )
        : undefined;
    if (branch !== undefined && last === undefined) {
      valueOf(await deps.deleteBranch(issue.number));
      say("deleted the branch an earlier build left, which is not a build of this spec that can be carried on");
    }

    // 3. A clone of exactly the base commit, with the earlier attempt's files written into it.
    const token = valueOf(await deps.readToken());
    const workspace = valueOf(
      await prepareWorkspace(
        { run: stoppable(deps.run, issue.signal), home: deps.home, ...deps.workspace },
        { repo: issue.repo, number: issue.number, token, commit: base },
      ),
    );
    try {
      say(`cloned ${issue.repo} at ${base.slice(0, 7)}, the base of spec ${run}`);
      let resumed: Resumed | undefined;
      if (branch !== undefined && last !== undefined) {
        await writeBranchFiles(deps.readFiles, workspace.workspace, branch);
        say(`carrying on from ${branch.head.slice(0, 7)}, after cycle ${last.cycle} (${last.phase}), which an earlier attempt pushed`);
        resumed = {
          head: branch.head,
          last,
          rounds: pushedFixRounds(
            branch.commits.map((commit) => commit.message),
            run,
          ),
        };
      }
      const pull = await build(issue, access, specHash, run, files, tests, base, workspace, { say, onOutput }, resumed);
      say(`pull request #${pull.number} opened: ${pull.url}`);
    } finally {
      await workspace.remove();
    }
  };

  async function build(
    issue: AgentIssue,
    access: NonNullable<AgentIssue["run"]>,
    specHash: string,
    run: string,
    files: { readonly spec: string; readonly plan: string },
    tests: readonly PlannedTest[],
    base: string,
    workspace: { readonly workspace: string; readonly dependencies: string; readonly dir: string },
    { say, onOutput }: ReturnType<typeof stageOutput>,
    resumed: Resumed | undefined,
  ): Promise<{ readonly number: number; readonly url: string }> {
    // The repository's settings at the base commit: how to run its tests, and which files are tests.
    const project = valueOf(await detectNodeProject(workspace.workspace));
    const config = valueOf(await readConfig(workspace.workspace));
    const suite = valueOf(testPlan(project, config));
    const rules = { testPaths: config?.tdd?.test_paths ?? DEFAULT_TEST_PATHS, maxStubLines: config?.tdd?.max_stub_lines ?? DEFAULT_MAX_STUB_LINES };
    const policy = { issue: issue.number, protectedPaths: deps.protectedPaths };
    // The refactor phase (Section 6.1): on unless the repository turns it off.
    const refactor = config?.tdd?.refactor !== false;
    const sandbox = { run: stoppable(deps.run, issue.signal), runtime: deps.runtime, image: deps.image, onOutput };

    say("installing the dependencies");
    const installed = await installDependencies({ ...sandbox, egressEnv: deps.egressEnv }, workspace, project);
    if (!installed.ok) {
      throw new Error(installed.error);
    }
    const folders = (name: string) => ({ workspace: workspace.workspace, dependencies: workspace.dependencies, outputs: join(workspace.dir, name) });

    // The tests where the build starts: what "every test that passed before"
    // means for the next red commit. At the base they must pass. After an
    // earlier attempt they pass too, unless its last commit was a red one
    // whose test fails: then the build goes on with that cycle's green phase.
    const start = valueOf(await runSuite(sandbox, folders("outputs-start"), suite, "verifier"));
    const from = startOf(start.results.passed, start.report, resumed?.last);
    if (from === undefined) {
      throw new Error(
        resumed === undefined
          ? `the tests do not pass on the base commit ${base.slice(0, 7)}`
          : `the tests do not pass on greenwright/issue-${issue.number} after cycle ${resumed.last.cycle}; delete that branch, and /wright retry builds from the start`,
      );
    }
    let before: readonly TddTest[] | undefined = start.report;

    let parent = resumed?.head ?? base;
    const notes: string[] = resumed === undefined ? [] : [`Cycles 1 to ${resumed.last.cycle} were pushed by an earlier attempt, and carried on from`];

    /**
     * One red-green-refactor cycle: the red phase (unless carrying on from
     * its green), then the green one unless the red test passed already or
     * the builder found it already there, then the refactor one after a green
     * commit when the cycle has one (a refused refactor is dropped). Each phase gets up to maxAttempts tries; each
     * accepted commit is pushed. `label` names the cycle in messages, `step`
     * gives each phase's trailer step.
     */
    async function runCycle(cycle: {
      readonly number: number;
      readonly test: PlannedTest;
      readonly finding?: BuildFinding;
      readonly label: string;
      /** The label with how many there are, for the line that starts each phase. */
      readonly heading: string;
      /** A phase's trailer step; "adjust" for the tests a green commit changes, pushed before it. */
      readonly step: (phase: BuildPhase | "adjust") => string;
      readonly skipRed: boolean;
      readonly cycleTests: readonly string[];
      /** Whether the cycle gets a refactor phase after its green commit. */
      readonly refactor: boolean;
    }): Promise<void> {
      let cycleTests = cycle.cycleTests;
      let covered = false;
      let unchanged = false;
      for (const phase of PHASES) {
        if (phase === "red" && cycle.skipRed) {
          continue;
        }
        // Only new production code is worth tidying: a cycle without a green commit has none.
        if (phase === "refactor" && (!cycle.refactor || covered)) {
          continue;
        }
        // The red commit's test passed with no production change: the behaviour is already there.
        if (phase === "green" && covered) {
          if (!unchanged) say(`${cycle.label} needs no green commit: its test passes already`);
          continue;
        }
        say(`${cycle.heading}, ${phase}: ${printable(cycle.test.name)}`);
        let feedback: string | undefined;
        let accepted = false;
        const attempts = phase === "refactor" ? Math.min(REFACTOR_ATTEMPTS, maxAttempts) : maxAttempts;
        for (let attempt = 1; attempt <= attempts && !accepted; attempt += 1) {
          // Cancelled: a stopped sandbox is no refused answer to try again.
          issue.signal?.throwIfAborted();
          const step = {
            spec: files.spec,
            plan: files.plan,
            cycle: cycle.number,
            test: cycle.test,
            phase,
            ...(feedback === undefined ? {} : { feedback }),
            ...(cycle.finding === undefined ? {} : { finding: cycle.finding }),
          };
          const built = await buildPhase(sandbox, workspace.workspace, access, step, deps.model, policy);
          if (!built.ok) {
            feedback = [`The builder's ${phase} commit cannot be used:`, `- ${built.error}`, ...(built.problems ?? []).map((problem) => `- ${problem}`)].join(
              "\n",
            );
            say(`attempt ${attempt} refused: ${printable(built.error)}`);
            continue;
          }
          if (built.value.manifest === undefined && phase === "refactor") {
            // Nothing worth improving: the green code stands as it is.
            say(`${cycle.label} needs no refactor commit: the builder found nothing to improve`);
            accepted = true;
            continue;
          }
          let manifest = built.value.manifest;
          if (manifest === undefined) {
            // Only a red phase gets here (green must change something):
            // the builder found the test already in the repository. Nothing to verify or push;
            // the cycle needs no green commit, and the reviewers are told.
            say(`${cycle.label} needs no commit: the builder found its test already there`);
            notes.push(`${capitalised(cycle.label)}: the builder changed nothing, finding the test already in the repository`);
            covered = true;
            unchanged = true;
            accepted = true;
            continue;
          }
          // A green commit that changes tests as well as production code: most
          // often an existing test the approved spec contradicts (it asked for
          // the old behaviour), which no commit could change before. Its tests
          // go first, as an adjust commit verified like a red one that changes
          // only tests: every test it changes either fails now (what it
          // expects changed) or still passes, and the cycle's tests still fail.
          // Then the production code goes on as the green commit, which must
          // make the changed tests pass too.
          if (phase === "green") {
            const split = splitTests(manifest, rules.testPaths, cycle.label);
            if (split !== undefined) {
              const paths = split.tests.files.map((file) => file.path).join(", ");
              say(`${cycle.label}'s green commit changes tests (${printable(paths)}): pushing them first as an adjust commit`);
              const adjusted = await verifyPhase(sandbox, {
                phase: "red",
                manifest: split.tests,
                folders: folders(`outputs-${cycle.step("adjust")}-${attempt}`),
                plan: suite,
                rules,
                context: { ...(before === undefined ? {} : { before }), keepFailing: cycleTests },
              });
              if (!adjusted.accepted) {
                feedback = adjusted.feedback.replace(
                  /^The verifier refused the red commit:/,
                  `The verifier refused the tests your green commit changes (${paths}), checked first as a commit that changes only tests:`,
                );
                say(`attempt ${attempt} refused by the verifier: ${printable(adjusted.problems[0] ?? "")}`);
                continue;
              }
              issue.signal?.throwIfAborted();
              const pushedTests = valueOf(await deps.push({ issue: issue.number, run, step: cycle.step("adjust"), base, parent, manifest: split.tests }));
              parent = pushedTests.sha;
              before = adjusted.tests ?? before;
              cycleTests = [...new Set([...cycleTests, ...adjusted.failing])];
              notes.push(
                `${capitalised(cycle.label)} (adjust): the green commit changed ${paths}; those changes went first, in a commit that changes only tests, verified to keep the cycle's tests failing`,
                ...adjusted.notes.map((note) => `${capitalised(cycle.label)} (adjust): ${note}`),
              );
              say(`pushed ${pushedTests.sha.slice(0, 7)}: ${printable(split.tests.message.split("\n")[0] ?? "")}`);
              if (split.production === undefined) {
                // Only tests: they are pushed, and green still has its work to do.
                feedback = `The tests your green commit changes (${paths}) were pushed as a commit of their own, which changes only tests. The green commit must change production code so that they, and the cycle's tests, pass.`;
                say(`attempt ${attempt} changed only tests: green still has to make them pass`);
                continue;
              }
              manifest = split.production;
            }
          }
          const context =
            phase === "red"
              ? { ...(before === undefined ? {} : { before }), expectedFailure: cycle.test.failure }
              : { ...(before === undefined ? {} : { before }), cycleTests };
          const verdict = await verifyPhase(sandbox, {
            phase,
            manifest,
            folders: folders(`outputs-${cycle.step(phase)}-${attempt}`),
            plan: suite,
            rules,
            context,
          });
          if (!verdict.accepted) {
            feedback = verdict.feedback;
            say(`attempt ${attempt} refused by the verifier: ${printable(verdict.problems[0] ?? "")}`);
            continue;
          }
          issue.signal?.throwIfAborted();
          const pushed = valueOf(await deps.push({ issue: issue.number, run, step: cycle.step(phase), base, parent, manifest }));
          parent = pushed.sha;
          before = verdict.tests ?? before;
          if (phase === "red") {
            cycleTests = verdict.failing;
            // Covered: new tests that pass already, or only old tests removed or rewritten.
            covered = verdict.covered !== undefined;
          }
          notes.push(...verdict.notes.map((note) => `${capitalised(cycle.label)} (${phase}): ${note}`));
          say(`pushed ${pushed.sha.slice(0, 7)}: ${printable(manifest.message.split("\n")[0] ?? "")}`);
          accepted = true;
        }
        if (!accepted && phase === "refactor") {
          // The verifier undid the refused attempts: the workspace holds the green code, which passes.
          say(`${cycle.label} keeps its green code: the refactor was refused ${attempts} times`);
          notes.push(`${capitalised(cycle.label)} (refactor): dropped after ${attempts} refused attempts; the green code stands`);
          continue;
        }
        if (!accepted) {
          const reason = (feedback ?? "").split("\n")[1]?.replace(/^- /, "") ?? "";
          throw new Error(`${cycle.label} (${phase}) was refused ${attempts} times: ${reason}`);
        }
      }
    }

    // The plan's cycles, from where the build starts. A branch with review
    // fixes on it has done them all.
    if ((resumed?.rounds ?? 0) === 0) {
      for (const [index, test] of tests.entries()) {
        const number = index + 1;
        if (number < from.cycle) {
          continue;
        }
        await runCycle({
          number,
          test,
          label: `cycle ${number}`,
          heading: `cycle ${number} of ${tests.length}`,
          step: (phase) => `cycle${number}.${phase}`,
          skipRed: number === from.cycle && from.phase === "green",
          cycleTests: number === from.cycle ? from.cycleTests : [],
          refactor,
        });
      }
    }

    // A round of review fixes (Section 7.3), when the reviewers asked for
    // changes on the branch: each blocking finding, as their check runs hold
    // it, gets a red-green cycle. The rounds are counted on the branch.
    if (resumed !== undefined) {
      const findings = valueOf(await deps.readFindings(resumed.head)).slice(0, MAX_FIXES_PER_ROUND);
      if (findings.length > 0) {
        const maxRounds = config?.review?.max_fix_rounds ?? DEFAULT_MAX_FIX_ROUNDS;
        if (resumed.rounds >= maxRounds) {
          throw new Error(`review still asks for changes after ${resumed.rounds} rounds of fixes, as many as review.max_fix_rounds allows`);
        }
        const round = resumed.rounds + 1;
        for (const [index, finding] of findings.entries()) {
          const number = index + 1;
          await runCycle({
            number,
            // The finding as the cycle's test: its title names it, its detail is the failure to reproduce.
            test: { name: finding.title, criterion: "review", failure: finding.detail },
            finding,
            label: `review round ${round}, fix ${number}`,
            heading: `review round ${round}, fix ${number} of ${findings.length}`,
            step: (phase) => `fix${round}.${number}.${phase}`,
            skipRed: false,
            cycleTests: [],
            // A fix is small and reviewed again at once: no refactor phase.
            refactor: false,
          });
        }
        notes.push(`Review round ${round}: ${findings.length} blocking ${findings.length === 1 ? "finding" : "findings"}, each fixed test first`);
      }
    }

    // A pull request with nothing in it would only waste the reviewers' time.
    if (parent === base) {
      throw new Error("the builder made no commit for any test of the plan, so there is nothing to review");
    }
    issue.signal?.throwIfAborted();
    const pull = valueOf(await deps.openPull({ issue: issue.number, run, title: titleOf(files.spec), body: pullBody(issue.number, specHash, tests, notes) }));
    // The cycle report on the head, as the "greenwright / tdd" check a ruleset can require.
    valueOf(await deps.publishCheck(tddCheckRun(parent, tests, notes)));
    return pull;
  }
}

/** Where an earlier attempt stopped: the branch's head, and the last step it pushed. */
interface Resumed {
  readonly head: string;
  readonly last: PushedStep;
  /** How many rounds of review fixes it pushed. */
  readonly rounds: number;
}

/**
 * Where the build starts, from the tests at the start and the last step an
 * earlier attempt pushed (none: from the base). Undefined when the tests
 * cannot be built on: failing at the base, or failing after an earlier
 * attempt in any way but the failing tests of a red or adjust commit.
 */
function startOf(
  passed: boolean,
  report: readonly TddTest[] | undefined,
  last: PushedStep | undefined,
): { readonly cycle: number; readonly phase: BuildPhase; readonly cycleTests: readonly string[] } | undefined {
  if (passed) {
    return { cycle: (last?.cycle ?? 0) + 1, phase: "red", cycleTests: [] };
  }
  // An adjust commit, like a red one, leaves tests failing for the green phase.
  if ((last?.phase !== "red" && last?.phase !== "adjust") || report === undefined || report.some((test) => test.outcome === "errored")) {
    return undefined;
  }
  const failing = report.filter((test) => test.outcome === "failed").map((test) => test.name);
  return failing.length === 0 ? undefined : { cycle: last.cycle, phase: "green", cycleTests: failing };
}

/**
 * A green `manifest` split into its tests and its production code (none when
 * it changes only tests), when it changes tests; undefined when it changes
 * none. The tests get a message of their own, naming the commit they came from.
 */
function splitTests(manifest: Manifest, testPaths: readonly string[], label: string): { readonly tests: Manifest; readonly production?: Manifest } | undefined {
  const tests = manifest.files.filter((file) => isTestPath(file.path, testPaths));
  const production = manifest.files.filter((file) => !isTestPath(file.path, testPaths));
  if (tests.length === 0) {
    return undefined;
  }
  const message = [
    "test(red): change the tests the approved spec contradicts",
    "",
    `Split by Greenwright from the green commit of ${label}, which changed these tests: a commit that changes only tests, verified to keep the cycle's tests failing. The green commit after it makes them pass.`,
  ].join("\n");
  return { tests: { message, files: tests }, ...(production.length === 0 ? {} : { production: { message: manifest.message, files: production } }) };
}

/** At most this many findings are fixed in one round; any more come back in the next review. */
const MAX_FIXES_PER_ROUND = 20;

/** `text` with its first letter in upper case, for a note that starts with a label. */
function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The pull request's title: SPEC.md's title, on one line. */
function titleOf(spec: string): string {
  const title = /^# (.+)$/m.exec(spec)?.[1] ?? "";
  return oneLine(title).slice(0, 100) || "Greenwright build";
}

/**
 * The pull request's body, in Greenwright's own words. The test names and
 * notes come from models and the repository's tests, so they are plain text
 * (plainMarkdown): no mentions, references or links.
 */
function pullBody(issue: number, specHash: string, tests: readonly PlannedTest[], notes: readonly string[]): string {
  return [
    `Closes #${issue}.`,
    "",
    `Built test first by Greenwright from the approved spec \`${specHash.slice(0, 12)}\`, which is in the issue's spec comment. Each test is one red commit, one green commit (none when its test passed already) and a refactor commit when the builder improved the code, each verified before it was pushed.`,
    "",
    "### Tests",
    "",
    ...tests.map((test, index) => `${index + 1}. ${plainMarkdown(test.name)} (${test.criterion})`),
    ...(notes.length === 0 ? [] : ["", "### Notes for reviewers", "", ...notes.map((note) => `- ${plainMarkdown(note)}`)]),
  ].join("\n");
}
