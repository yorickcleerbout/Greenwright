// What the status comment says in each state (Section 4.3): where the run is,
// and what, if anything, a person should do next. Written by Greenwright
// only: nothing here comes from the issue or its comments.
import type { IssueState } from "@greenwright/core";
import type { Status } from "@greenwright/github";

/**
 * The status for `state`.
 *
 * Stub: says nothing useful.
 */
export function statusFor(_state: IssueState): Status {
  return { headline: "Status", detail: "" };
}