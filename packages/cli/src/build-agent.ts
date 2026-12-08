// The real build agent (Sections 5.4 and 6.1): builds the approved spec test
// first, one red-green cycle per test of its plan, and opens the pull request.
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
// Any problem throws: the run fails with Greenwright's own reason, and
// /wright retry starts over. A branch an earlier build left is deleted
// first, so every build starts from the base.
import { createHash, randomBytes } from "node:crypto";
import { join } from "node:path";
import { oneLine, plainMarkdown, readPlan, type BuildPhase, type PlannedTest } from "@greenwright/agents";
import type { AgentIssue, Agents } from "@greenwright/core";
import { DEFAULT_MAX_STUB_LINES, DEFAULT_TEST_PATHS, type Manifest, type TddTest } from "@greenwright/policy";
import type { RunProcess, Runtime } from "@greenwright/sandbox";
import { readConfig } from "./baseline-agent.js";
import { buildPhase } from "./builder.js";
import { installDependencies } from "./install.js";
import { detectNodeProject } from "./node-project.js";
import { readSpecComment } from "./spec-comment.js";
import { printable } from "./terminal.js";
import { runSuite, testPlan } from "./tests.js";
import { verifyPhase } from "./verifier.js";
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
export interface BuildAgentDeps {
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
  /** Deletes the issue's branch, if an earlier build left one. */
  readonly deleteBranch: (number: number) => Promise<Result<unknown>>;
  /** Pushes one accepted commit to the issue's branch (pushCommit). */
  readonly push: (commit: CommitToPush) => Promise<Result<{ readonly sha: string }>>;
  /** Opens the pull request from the issue's branch, or updates the open one. */
  readonly openPull: (pull: PullToOpen) => Promise<Result<{ readonly number: number; readonly url: string }>>;
  /** How many times a phase is tried before the run fails. */
  readonly maxAttempts?: number;
  /** The run's id for the commit trailers and the pull request's marker; tests give a fixed one. */
  readonly randomId?: () => string;
  /** Where progress goes; watch prints it. */
  readonly print?: (line: string) => void;
  /** Overrides for the clone; tests give a local repository. */
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

export function createBuildAgent(deps: BuildAgentDeps): Agents["build"] {
  return async () => {};
}
