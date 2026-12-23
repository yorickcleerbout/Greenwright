// Whether a person may merge an issue's pull request from the dashboard
// (ADR-0025). GitHub enforces the rules of the branch, but a repository may
// have none, and an App can be let past them: so this asks for more, and
// asks it again right before the merge.
import type { MergeView } from "@greenwright/core";
import type { MergeFacts, PullCheck } from "@greenwright/github";

/** What GitHub says of a pull request that nothing keeps from being merged. */
const MERGEABLE = new Set(["clean", "has_hooks"]);
/** The check Greenwright publishes on every commit it built, test first. */
const BUILT = "greenwright / tdd";

/** What the dashboard shows of the pull request, with the first reason, if any, that it cannot be merged from there. */
export function mergeViewOf(facts: MergeFacts): MergeView {
  const { pull, headSha, base, commits, files, additions, deletions } = facts;
  const [method] = facts.methods;
  const problem = problemOf(facts);
  return {
    pull,
    headSha,
    base,
    commits,
    files,
    additions,
    deletions,
    checks: facts.checks.map(({ name, state }) => ({ name, state })),
    ...(method === undefined ? {} : { method }),
    ...(problem === undefined ? {} : { problem }),
  };
}

/** The first thing in the way, the one a person has to deal with first; it completes "it cannot be merged from here now: …". */
function problemOf({ base, defaultBranch, draft, mergeable, mergeState, checks, moreChecks, rules, methods }: MergeFacts): string | undefined {
  if (draft) return "it is a draft";
  // Greenwright only opens pull requests to the default branch: someone moved this one.
  if (base !== defaultBranch) return `it goes to ${base}, not to ${defaultBranch}`;
  if (rules.mergeQueue === true) return `${base} has a merge queue: add it to the queue on GitHub`;
  if (mergeable === false) return `it conflicts with ${base}: solve that on GitHub`;

  const failed = named(checks, "failed");
  if (failed.length > 0) return `${failed.length === 1 ? "this check" : "these checks"} failed: ${failed.join(", ")}`;
  const running = named(checks, "running");
  if (running.length > 0) return `${running.length === 1 ? "this check still runs" : "these checks still run"}: ${running.join(", ")}`;
  if (moreChecks) return "it has more checks than Greenwright reads";
  // Anyone who can run CI can publish a check of that name: only the App's own counts.
  if (!checks.some(({ name, own }) => own && name === BUILT)) return "Greenwright did not check its newest commit: someone else pushed it";
  const missing = rules.requiredChecks.find(({ context }) => !checks.some(({ name }) => name === context));
  if (missing !== undefined) return `${base} requires a check that has not started: ${missing.context}`;

  if (mergeable === undefined) return `GitHub is still working out whether it conflicts with ${base}`;
  if (mergeState === "behind") return `${base} has moved on, and its rules ask for a branch that is up to date: update it on GitHub`;
  if (mergeState === "blocked") {
    const asked = rules.requiredApprovals;
    const approvals =
      asked === 0 ? "" : `: they ask for ${asked} approving review${asked === 1 ? "" : "s"}, which ${asked === 1 ? "is" : "are"} given on GitHub`;
    return `the rules for ${base} are not met yet${approvals}`;
  }
  if (mergeState === "unstable") return "a check failed, or still runs";
  // A state GitHub has not told of is no yes.
  if (!MERGEABLE.has(mergeState)) return "GitHub does not say it can be merged";
  return methods.length === 0 ? `the repository's settings and the rules for ${base} leave no way to merge it` : undefined;
}

const named = (checks: readonly PullCheck[], state: PullCheck["state"]): string[] => checks.filter((check) => check.state === state).map(({ name }) => name);
