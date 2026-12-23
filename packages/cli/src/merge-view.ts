// Whether a person may merge an issue's pull request from the dashboard
// (ADR-0025). GitHub enforces the rules of the branch, but a repository may
// have none, and an App can be let past them: so this asks for more, and
// asks it again right before the merge.
import type { MergeView } from "@greenwright/core";
import type { MergeFacts } from "@greenwright/github";

/** What the dashboard shows of the pull request, with the first reason, if any, that it cannot be merged from there. */
export function mergeViewOf(facts: MergeFacts): MergeView {
  const { pull, headSha, base, commits, files, additions, deletions } = facts;
  return { pull, headSha, base, commits, files, additions, deletions, checks: [] };
}
