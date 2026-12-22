// The real spec agent (Sections 5.2 and 5.3): one clone of the default
// branch, then the spec writer and the planner, each in its own sandbox, on
// the one model run the orchestrator opened for both. SPEC.md and PLAN.md are
// posted in the issue's spec comment, edited in place on every revision, and
// returned as the text the spec hash is taken over.
//
// Two things force a maintainer's approval whatever the limits say (ADR-0005,
// Section 8.5): an issue author without write access, and a plan that adds a
// test framework. After /wright revise, the spec writer gets the notes and,
// read back from the spec comment, the spec they revise; the hash proves it
// is that spec.
//
// Any problem throws: the run fails with Greenwright's own reason, and
// /wright retry runs the step again. Nothing is posted unless both the spec
// and the plan were accepted.
import { createHash } from "node:crypto";
import type { IntakeIssue } from "@greenwright/agents";
import type { AgentIssue, Agents, SpecAndPlanResult } from "@greenwright/core";
import { stoppable, type RunProcess, type Runtime } from "@greenwright/sandbox";
import { writePlan } from "./planner.js";
import { readSpecComment, renderSpecComment, specText } from "./spec-comment.js";
import { writeSpec } from "./spec-writer.js";
import { printable } from "./terminal.js";
import { stageOutput, type StageDeps } from "./stage-output.js";
import { prepareWorkspace, type WorkspaceDeps } from "./workspace.js";

type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** What the spec agent needs: the sandboxes, the models, and what it reads and writes on GitHub. */
export interface SpecAgentDeps extends StageDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  /** The user's home directory: run folders live in ~/.greenwright/runs. */
  readonly home: string;
  /** The pinned Node.js image the agent loop runs on. */
  readonly image: string;
  /** The models the host config gives the spec writer and the planner. */
  readonly models: { readonly specWriter: string; readonly planner: string };
  /** An installation token that can read the repository's contents, for the clone. */
  readonly readToken: () => Promise<Result<string>>;
  /** The issue: title, body and comments, read just before the run. */
  readonly readIssue: (number: number) => Promise<Result<IntakeIssue>>;
  /** Whether `login` has write access to the repository. */
  readonly authorCanWrite: (login: string) => Promise<Result<boolean>>;
  /** The text of the issue's spec comment (the App's own), if there is one. */
  readonly readSpecComment: (number: number) => Promise<Result<string | undefined>>;
  /** Writes the issue's spec comment (its text, without the marker). */
  readonly writeSpecComment: (number: number, text: string) => Promise<Result<undefined>>;
  /** Overrides for the clone; tests give a local repository. */
  readonly workspace?: Pick<WorkspaceDeps, "remoteUrl" | "protocols" | "randomId">;
}

/** The value of `result`, or a thrown error with its reason: the run fails, and can be retried. */
function valueOf<T>(result: Result<T>): T {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
}

/** The SHA-256 of `text`, in hexadecimal: the spec hash (ADR-0005). */
function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The spec agent. */
export function createSpecAgent(deps: SpecAgentDeps): Agents["specAndPlan"] {
  return async (issue: AgentIssue): Promise<SpecAndPlanResult> => {
    const { say, onOutput } = stageOutput(deps, issue.number, "spec");
    const access = issue.run;
    if (access === undefined) {
      throw new Error("the spec agent needs a model run, and none was opened");
    }

    const read = valueOf(await deps.readIssue(issue.number));
    const revision = issue.revision === undefined ? undefined : { notes: issue.revision.notes, ...(await previousSpec(issue, say)) };

    const token = valueOf(await deps.readToken());
    const workspace = valueOf(
      await prepareWorkspace({ run: stoppable(deps.run, issue.signal), home: deps.home, ...deps.workspace }, { repo: issue.repo, number: issue.number, token }),
    );
    let spec;
    let plan;
    try {
      say(`cloned ${issue.repo} at ${workspace.commit.slice(0, 7)}`);
      const sandbox = { run: stoppable(deps.run, issue.signal), runtime: deps.runtime, image: deps.image, onOutput };

      say(`writing the spec (${printable(deps.models.specWriter)})`);
      spec = valueOf(await writeSpec(sandbox, workspace.workspace, access, read, deps.models.specWriter, revision));
      say(`${spec.spec.acceptanceCriteria.length} acceptance criteria, in ${spec.turns} turns`);

      issue.signal?.throwIfAborted();
      say(`planning (${printable(deps.models.planner)})`);
      plan = valueOf(
        await writePlan(
          sandbox,
          workspace.workspace,
          access,
          { markdown: spec.markdown, criteria: spec.spec.acceptanceCriteria.length },
          deps.models.planner,
          workspace.commit,
        ),
      );
      say(`${plan.plan.tests.length} test(s) planned, in ${plan.turns} turns`);
    } finally {
      await workspace.remove();
    }

    const files = specText(spec.markdown, plan.markdown);
    const hash = sha256(files.text);
    issue.signal?.throwIfAborted();
    valueOf(await deps.writeSpecComment(issue.number, valueOf(renderSpecComment(files.spec, files.plan, hash))));
    say(`spec comment written, spec ${hash.slice(0, 12)}`);

    // Either reason alone is enough; both are told, so the maintainer knows why.
    const reasons: string[] = [];
    if (!valueOf(await deps.authorCanWrite(read.author))) reasons.push("the issue's author cannot write to the repository");
    if (plan.plan.bootstrap !== undefined) reasons.push("the plan adds a test framework");
    if (reasons.length > 0) say(`a maintainer must approve this spec: ${reasons.join(", and ")}`);
    return { text: files.text, forceApproval: reasons.length > 0 };
  };

  /**
   * The spec a revision is about, read back from the spec comment: only when
   * its hash is the one the maintainer revised, so the notes and the spec
   * belong together. Otherwise the spec writer gets the notes alone.
   */
  async function previousSpec(issue: AgentIssue, say: (line: string) => void): Promise<{ readonly previous?: string }> {
    const body = valueOf(await deps.readSpecComment(issue.number));
    const files = body === undefined ? undefined : readSpecComment(body);
    if (files !== undefined && sha256(files.spec + files.plan) === issue.revision?.specHash) {
      return { previous: files.spec };
    }
    say("the spec being revised is not in the spec comment any more; the spec writer gets the notes alone");
    return {};
  }
}
