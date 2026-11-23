// What the status comment says in each state (Section 4.3): where the run is,
// and what, if anything, a person should do next. Written by Greenwright
// only: nothing here comes from the issue or its comments.
import type { IssueState, Usage } from "@greenwright/core";
import type { Status } from "@greenwright/github";

/** How much of a spec hash is shown: enough to approve with (ADR-0005). */
const SHOWN_HASH_LENGTH = 12;

/** A reminder that the agents are stand-ins, until real ones exist. */
const STAND_IN = "The agents are stand-ins for now: nothing is built yet.";

/** The status for `state`. */
export function statusFor(state: IssueState, _usage?: Usage): Status {
  switch (state.kind) {
    case "intake":
      return { headline: "Picked up", detail: "Greenwright has picked up this issue and will read it next. Nothing is needed from you yet." };
    case "needs-info":
      return { headline: "Needs more information", detail: "Greenwright needs more information before it can work on this issue." };
    case "declined":
      return { headline: "Declined", detail: "Greenwright will not work on this issue." };
    case "baseline":
      return { headline: "Checking the existing tests", detail: STAND_IN };
    case "blocked":
      return {
        headline: "Blocked: the existing tests fail",
        detail: `${state.reason}\n\nFix the tests on the default branch, then comment \`/wright retry\`.`,
      };
    case "spec-and-plan":
      return { headline: "Writing the spec", detail: STAND_IN };
    case "awaiting-spec-approval": {
      const shown = state.specHash.slice(0, SHOWN_HASH_LENGTH);
      return {
        headline: "Waiting for spec approval",
        detail: [
          `The spec is ready (spec \`${shown}\`). ${STAND_IN}`,
          "",
          "Someone with write access can approve it by commenting:",
          "",
          `\`/wright approve ${shown}\``,
          "",
          "or ask for changes with `/wright revise <what to change>`.",
        ].join("\n"),
      };
    }
    case "build":
      return { headline: "Building", detail: STAND_IN };
    case "review":
      return { headline: "Reviewing", detail: STAND_IN };
    case "awaiting-pr-approval":
      return {
        headline: "Waiting for pull request approval",
        detail: `${STAND_IN} With real agents, the pull request would now be ready for a maintainer to review and merge.`,
      };
    case "merged":
      return { headline: "Merged", detail: "The pull request was merged. This run is finished." };
    case "failed":
      return {
        headline: `Failed during ${state.from.kind}`,
        detail: `${state.reason}\n\nComment \`/wright retry\` to resume where it stopped, or \`/wright cancel\` to stop.`,
      };
    case "cancelled":
      return { headline: "Cancelled", detail: "This run was cancelled. Remove and re-add the label to start a new one." };
    default:
      return assertNever(state);
  }
}

function assertNever(value: never): never {
  throw new Error(`unexpected state ${JSON.stringify(value)}`);
}