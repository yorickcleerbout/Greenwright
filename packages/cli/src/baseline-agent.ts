// The real baseline agent (Section 6.2, ADR-0016): before anything is
// planned, the existing tests must pass on the default branch. It clones the
// branch, finds the Node.js project, installs its dependencies in the install
// sandbox and runs its tests in the baseline sandbox, then removes the run's
// folder again. No model is involved.
//
// What it finds decides where the issue goes:
// - green: on to the spec;
// - red, or tests that cannot run (no lockfile, an install that fails, no
//   report): blocked, with the reason in the status comment, until a
//   maintainer fixes the default branch and comments /wright retry;
// - GitHub out of reach (no token, no clone): it throws, so the run fails
//   and /wright retry tries again, since nothing is wrong with the repository.
//
// The reason is Markdown for the status comment, in Greenwright's own words.
// Anything in it that comes from the repository (test names, errors that
// quote package names or paths) is made plain text with plainMarkdown, so it
// can format nothing, ping nobody and link nowhere.
import { join } from "node:path";
import { plainMarkdown } from "@greenwright/agents";
import { MAX_CONFIG_LENGTH, parseRepoConfig, type RepoConfig } from "@greenwright/config";
import { readRegularFile } from "@greenwright/platform";
import type { AgentIssue, Agents, BaselineResult } from "@greenwright/core";
import { stoppable, type RunProcess, type Runtime } from "@greenwright/sandbox";
import { installDependencies } from "./install.js";
import { detectNodeProject } from "./node-project.js";
import { printable } from "./terminal.js";
import { runTests, testPlan, type TestResults } from "./tests.js";
import { stageOutput, type StageDeps } from "./stage-output.js";
import { prepareWorkspace, type WorkspaceDeps } from "./workspace.js";

/** What the baseline agent needs. */
export interface BaselineAgentDeps extends StageDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  /** The user's home directory: run folders live in ~/.greenwright/runs. */
  readonly home: string;
  /** The pinned Node.js image, for the install and the tests. */
  readonly image: string;
  /** Sends the install's HTTPS through the egress proxy (from the running proxies). */
  readonly egressEnv: Readonly<Record<string, string>>;
  /** An installation token that can read the repository's contents. */
  readonly readToken: () => Promise<{ readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string }>;
  /** Overrides for the clone; tests give a local repository. */
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

/** The repository's own settings file, read from the cloned commit. */
const CONFIG_FILE = ".greenwright/config.yml";

/** The most failing tests named in the status comment; the rest are counted. */
const MAX_NAMED = 20;

/** The baseline agent. */
export function createBaselineAgent(deps: BaselineAgentDeps): Agents["baseline"] {
  return async (issue) => {
    const { say, onOutput } = stageOutput(deps, issue.number, "baseline");

    // No token or no clone: GitHub is out of reach, not the repository at fault.
    const token = await deps.readToken();
    if (!token.ok) {
      throw new Error(token.error);
    }
    const prepared = await prepareWorkspace(
      { run: stoppable(deps.run, issue.signal), home: deps.home, ...deps.workspace },
      { repo: issue.repo, number: issue.number, token: token.value },
    );
    if (!prepared.ok) {
      throw new Error(prepared.error);
    }
    const workspace = prepared.value;
    const commit = workspace.commit.slice(0, 7);

    try {
      return await check(issue, workspace, commit, { say, onOutput });
    } finally {
      await workspace.remove();
    }
  };

  /** The baseline of the cloned commit. */
  async function check(
    issue: AgentIssue,
    workspace: { readonly workspace: string; readonly dependencies: string; readonly dir: string },
    commit: string,
    { say, onOutput }: ReturnType<typeof stageOutput>,
  ): Promise<BaselineResult> {
    const cannot = (error: string): BaselineResult => {
      say(`cannot run the tests: ${printable(error)}`);
      return { green: false, reason: `Greenwright cannot run the existing tests on the default branch (commit \`${commit}\`): ${plainMarkdown(error)}` };
    };

    const project = await detectNodeProject(workspace.workspace);
    if (!project.ok) {
      return cannot(project.error);
    }
    say(`cloned ${issue.repo} at ${commit} (${project.value.manager})`);

    // The settings of the commit being tested, not of whatever the default branch says later.
    const config = await readConfig(workspace.workspace);
    if (!config.ok) {
      return cannot(config.error);
    }
    const plan = testPlan(project.value, config.value);
    if (!plan.ok) {
      return cannot(plan.error);
    }

    say("installing the dependencies");
    const installed = await installDependencies(
      { run: stoppable(deps.run, issue.signal), runtime: deps.runtime, image: deps.image, egressEnv: deps.egressEnv, onOutput },
      { workspace: workspace.workspace, dependencies: workspace.dependencies },
      project.value,
    );
    if (!installed.ok) {
      return cannot(installed.error);
    }

    say(`running the tests: ${printable(plan.value.command.join(" "))}`);
    const tested = await runTests(
      { run: stoppable(deps.run, issue.signal), runtime: deps.runtime, image: deps.image, onOutput },
      { workspace: workspace.workspace, dependencies: workspace.dependencies, outputs: join(workspace.dir, "outputs") },
      plan.value,
    );
    if (!tested.ok) {
      return cannot(tested.error);
    }
    if (tested.value.passed) {
      say(tested.value.tests === undefined ? "green" : `green, ${tested.value.tests.total} test(s)`);
      return { green: true };
    }
    say(`red, exit code ${tested.value.exitCode}`);
    return { green: false, reason: `The existing tests fail on the default branch (commit \`${commit}\`): ${describeRed(tested.value)}` };
  }
}

/** What failed, for the status comment. */
function describeRed(results: TestResults): string {
  const { tests, exitCode } = results;
  if (tests === undefined) {
    return `the test command ended with exit code ${exitCode}. The failing tests are not named, because this repository sets \`tdd.report: exit-code\`.`;
  }
  if (tests.failingCount === 0) {
    return `the test command ended with exit code ${exitCode}, although its JUnit report names no failing test.`;
  }
  const named = tests.failing.slice(0, MAX_NAMED).map((name) => `- ${plainMarkdown(name)}`);
  const more = tests.failingCount - named.length;
  return [`${tests.failingCount} of ${tests.total} failed.`, "", ...named, ...(more > 0 ? [`- and ${more} more`] : [])].join("\n");
}

/**
 * The repository's config in the clone, or undefined when it has none. Read
 * like every file of the clone: without following a link, and bounded.
 */
export async function readConfig(
  workspace: string,
): Promise<{ readonly ok: true; readonly value: RepoConfig | undefined } | { readonly ok: false; readonly error: string }> {
  // A character takes at most four bytes in UTF-8; parseRepoConfig checks the exact length.
  const read = await readRegularFile(join(workspace, CONFIG_FILE), MAX_CONFIG_LENGTH * 4);
  switch (read.kind) {
    case "missing":
      return { ok: true, value: undefined };
    case "not-regular":
      return { ok: false, error: `${CONFIG_FILE} is not a regular file` };
    case "too-large":
      return { ok: false, error: `${CONFIG_FILE} is larger than ${MAX_CONFIG_LENGTH} characters` };
    case "error":
      return { ok: false, error: `${CONFIG_FILE} cannot be read: ${read.message}` };
  }
  const parsed = parseRepoConfig(read.text);
  if (!parsed.ok) {
    const problems = parsed.errors.map((error) => (error.path === "" ? error.message : `${error.path}: ${error.message}`));
    return { ok: false, error: `${CONFIG_FILE} is not valid: ${problems.join("; ")}` };
  }
  return { ok: true, value: parsed.value };
}
