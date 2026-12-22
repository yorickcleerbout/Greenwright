// The real intake agent (Section 5.1), as the orchestrator calls it: it reads
// the issue just before the run, asks the model from inside the intake
// sandbox, and returns the verdict with what the author should read. A run
// that cannot be done throws, and the orchestrator records a failed run with
// the message, which is always Greenwright's own words.
import type { IntakeIssue } from "@greenwright/agents";
import type { Agents } from "@greenwright/core";
import { stoppable } from "@greenwright/sandbox";
import { runIntake, type IntakeRunDeps } from "./intake-runner.js";
import { stageOutput, type OutputSink } from "./stage-output.js";

/** What the intake agent needs: how to run it, its model, and how to read an issue. */
export interface IntakeAgentDeps extends IntakeRunDeps {
  /** Told what the stage says while it works. */
  readonly output?: OutputSink | undefined;
  /** The model the host config gives the intake agent. */
  readonly model: string;
  /** Reads the issue and its comments (without Greenwright's own), just before the run. */
  readonly readIssue: (number: number) => Promise<{ readonly ok: true; readonly value: IntakeIssue } | { readonly ok: false; readonly error: string }>;
}

/** The intake agent. */
export function createIntakeAgent(deps: IntakeAgentDeps): Agents["intake"] {
  return async (issue) => {
    if (issue.run === undefined) {
      throw new Error("intake needs model access, and the run has none");
    }
    // Only for who watches: the terminal gets the state change that follows.
    const { say } = stageOutput({ output: deps.output }, issue.number, "intake");
    say("reading the issue");
    const read = await deps.readIssue(issue.number);
    if (!read.ok) {
      throw new Error(read.error);
    }
    const answer = await runIntake({ ...deps, run: stoppable(deps.run, issue.signal) }, read.value, issue.run, deps.model);
    if (!answer.ok) {
      throw new Error(answer.error);
    }
    const decision = answer.value;
    switch (decision.verdict) {
      case "actionable":
        say("clear enough to start");
        return { verdict: "actionable" };
      case "needs-info":
        say(`${decision.questions.length} question(s) for its author`);
        return { verdict: "needs-info", questions: decision.questions };
      case "declined":
        say("not for Greenwright");
        return { verdict: "declined", reason: decision.reason };
    }
  };
}
