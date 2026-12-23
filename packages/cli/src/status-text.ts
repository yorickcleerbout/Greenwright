// What the status comment says in each state (Section 4.3): where the run is,
// and what, if anything, a person should do next. Written by Greenwright
// only: nothing here comes from the issue or its comments.
import type { IssueLimits, IssueState, Usage } from "@greenwright/core";
import type { Status } from "@greenwright/github";
import { plainMarkdown } from "@greenwright/agents";

/** How much of a spec hash is shown: enough to approve with (ADR-0005). */
const SHOWN_HASH_LENGTH = 12;

/** An issue whose agents wait for a free slot (ADR-0023): how many issues' agents run at once. */
export interface Waiting {
  readonly maxRuns: number;
}

/**
 * The status for `state`, ending with what the AI models have used for the
 * issue so far when `usage` is given (watch gives it when it runs the model
 * proxy, Section 8.4).
 */
export function statusFor(state: IssueState, usage?: Usage, limits?: IssueLimits, waiting?: Waiting, lastAction?: string): Status {
  const status = statusOfState(state);
  const parts = [status.detail];
  if (waiting !== undefined) {
    const issues = waiting.maxRuns === 1 ? "1 issue" : `${waiting.maxRuns} issues`;
    parts.push(`Waiting for its turn: this machine runs the agents of ${issues} at a time, across every repository it serves.`);
  }
  if (lastAction !== undefined) {
    parts.push(`Last action: ${lastAction}.`);
  }
  if (usage !== undefined) {
    parts.push(`AI models used for this issue so far: ${describeUsage(usage, limits)}.`);
  }
  return { ...status, detail: parts.join("\n\n") };
}

/**
 * "12,345 tokens, $0.43", or with the issue's limits "12,345 of 3,000,000
 * tokens, $0.43 of $40.00"; a cost below a cent that is not nothing is
 * "less than $0.01".
 */
function describeUsage(usage: Usage, limits: IssueLimits | undefined): string {
  const money = usage.costUsd > 0 && usage.costUsd < 0.005 ? "less than $0.01" : `$${usage.costUsd.toFixed(2)}`;
  const tokens = usage.tokens.toLocaleString("en-US");
  if (limits === undefined) return `${tokens} tokens, ${money}`;
  return `${tokens} of ${limits.maxTokens.toLocaleString("en-US")} tokens, ${money} of $${limits.maxCostUsd.toFixed(2)}`;
}

/** The status for `state` alone. */
function statusOfState(state: IssueState): Status {
  switch (state.kind) {
    case "intake":
      return { headline: "Picked up", detail: "Greenwright has picked up this issue and will read it next. Nothing is needed from you yet." };
    case "needs-info":
      return {
        headline: "Needs more information",
        detail:
          state.questions === undefined
            ? "Greenwright needs more information before it can work on this issue."
            : [
                "Greenwright needs more information before it can work on this issue:",
                "",
                // Written by a model that read someone else's issue: plain text only (Section 5.1).
                ...state.questions.map((question) => `- ${plainMarkdown(question)}`),
                "",
                "Answer them in a comment on this issue (as its author); Greenwright reads the issue again when you have.",
              ].join("\n"),
      };
    case "declined":
      return {
        headline: "Declined",
        detail: `Greenwright will not work on this issue.${state.reason === undefined ? "" : `\n\nWhy: ${plainMarkdown(state.reason)}`}`,
      };
    case "baseline":
      return {
        headline: "Checking the existing tests",
        detail: "Greenwright is running the existing tests on the default branch, in a sandbox without network access. Nothing is needed from you yet.",
      };
    case "blocked":
      // The reason is Markdown the baseline agent wrote: its own words, with
      // anything from the repository (test names, errors) already made plain
      // text there. It says what blocks: failing tests, or why they could not run.
      return {
        headline: "Blocked",
        detail: `${state.reason}\n\nFix this on the default branch, then add the \`wright:retry\` label, or comment \`/wright retry\`.`,
      };
    case "spec-and-plan":
      return {
        headline: "Writing the spec",
        detail:
          "Greenwright is writing the spec and the plan, reading the code in sandboxes that can reach nothing but the AI model. Nothing is needed from you yet.",
      };
    case "awaiting-spec-approval": {
      const shown = state.specHash.slice(0, SHOWN_HASH_LENGTH);
      return {
        headline: "Waiting for spec approval",
        detail: [
          `The spec and plan are ready (spec \`${shown}\`): read them in Greenwright's spec comment on this issue.`,
          "",
          // The labels first (ADR-0023); the commands still work throughout 1.x.
          "Someone with write access can approve them by adding the `wright:approve` label, or by commenting:",
          "",
          `\`/wright approve ${shown}\``,
          "",
          "To ask for changes, write them in a comment and add the `wright:revise` label, or comment `/wright revise <what to change>`.",
        ].join("\n"),
      };
    }
    case "build":
      // What the builder does (Section 6.1), in the words of someone who
      // reads the issue: a stranger should see work going on, not wonder.
      return {
        headline: "Building",
        detail:
          "Greenwright is building the change test first: for each planned test a failing test, then the code that makes it pass, then a refactor where the code can improve. Each commit is verified before it is pushed to the branch. Nothing is needed from you yet.",
      };
    case "review":
      return {
        headline: "Reviewing",
        detail:
          "Greenwright's reviewers are reading the pull request; each reports a check run on it, and blocking findings go back to the builder. Nothing is needed from you yet.",
      };
    case "awaiting-pr-approval":
      // Greenwright never merges on its own: the human approval is the last gate (Section 7.4).
      return {
        headline: "Waiting for pull request approval",
        detail: `The pull request is ready: built test first from spec \`${state.specHash.slice(0, SHOWN_HASH_LENGTH)}\` and passed by Greenwright's reviewers. A maintainer can now review and merge it; Greenwright never merges on its own.`,
      };
    case "merged":
      return { headline: "Merged", detail: "The pull request was merged. This run is finished." };
    case "failed":
      // The reason is Greenwright's own words, but it can quote what others
      // wrote: a test's name and failure from a model-written test, a
      // verifier problem naming a file. Plain text, so none of it mentions
      // anyone, links anywhere or fakes a marker.
      return {
        headline: `Failed during ${state.from.kind}`,
        detail: `${plainMarkdown(state.reason)}\n\nAdd the \`wright:retry\` label to resume where it stopped, or \`wright:cancel\` to stop; the comments \`/wright retry\` and \`/wright cancel\` do the same.`,
      };
    case "cancelled":
      // Final: adding the label again changes nothing, so it is not suggested.
      return {
        headline: "Cancelled",
        detail: `${
          state.closedPull === undefined
            ? "This run was cancelled."
            : `Pull request #${state.closedPull} was closed without merging, so this run was cancelled.`
        } This issue's run is over: to have Greenwright try again, open a new issue.`,
      };
    default:
      return assertNever(state);
  }
}

function assertNever(value: never): never {
  throw new Error(`unexpected state ${JSON.stringify(value)}`);
}
