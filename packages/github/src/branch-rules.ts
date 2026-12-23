// What the rules on a branch demand before a pull request can be merged
// into it: the status checks it requires (and from which App), and how many
// approving reviews. `greenwright check --repo` reads them to tell a
// maintainer whether Greenwright's checks actually stop a merge (ADR-0004).
// The endpoint needs only metadata: read, which every token has.
import { z } from "zod";
import { readPages } from "./pages.js";
import { githubSays } from "./pull-request.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** One required status check: its name, and the App it must come from, if any. */
export interface RequiredCheck {
  readonly context: string;
  /** The App ID the check must come from; absent when any source will do. */
  readonly integrationId?: number;
}

/** The merge requirements of a branch, from every ruleset that applies to it. */
export interface BranchRules {
  readonly requiredChecks: readonly RequiredCheck[];
  /** The most approving reviews any ruleset requires; 0 when none does. */
  readonly requiredApprovals: number;
  /** The merge methods the rules leave, when they limit them. */
  readonly methods?: readonly ("merge" | "rebase" | "squash")[];
  /** Present when the branch is only merged into through a merge queue. */
  readonly mergeQueue?: true;
  /** Present when GitHub has no rulesets for this repository: a private one on a free plan. No rule holds there. */
  readonly unavailable?: true;
}

/**
 * One rule as GitHub lists it. Only the kinds whose parameters this reads are checked
 * closely; every other kind (deletion, signatures, …) is passed over.
 */
const Rule = z.object({ type: z.string(), parameters: z.unknown().optional() });
const ChecksParameters = z.object({
  required_status_checks: z.array(z.object({ context: z.string().min(1), integration_id: z.number().int().positive().optional() })),
});
const PullRequestParameters = z.object({
  required_approving_review_count: z.number().int().nonnegative(),
  allowed_merge_methods: z.array(z.string()).optional(),
});
/** "Upgrade to GitHub Pro or make this repository public to enable this feature." */
const NEEDS_PLAN = /^upgrade to github\b/i;
const METHODS = ["merge", "rebase", "squash"] as const;

/**
 * The rules on `branch` of `repo`, from GitHub's rules for a branch: every
 * ruleset that applies, together. Never throws.
 */
export async function readBranchRules(token: string, repo: RepoRef, branch: string, fetchImpl: typeof fetch = fetch): Promise<Result<BranchRules>> {
  const where = `${repo.owner}/${repo.name}'s branch ${branch}`;
  // As it is: GitHub takes "release/1.x" in the path, and callGitHub refuses
  // any character that could change which endpoint is called.
  const response = await readPages(fetchImpl, { method: "GET", path: `/repos/${repo.owner}/${repo.name}/rules/branches/${branch}`, token });
  if (!response.ok) return response;
  if (response.value.status !== 200) {
    const { status, refusal } = response.value;
    const said = githubSays(refusal);
    // GitHub has no rulesets for a private repository on a free plan, and says
    // so with a refusal. Any other refusal could hide rules that do hold.
    if (status === 403 && said !== undefined && NEEDS_PLAN.test(said)) {
      return { ok: true, value: { requiredChecks: [], requiredApprovals: 0, unavailable: true } };
    }
    return { ok: false, error: `GitHub answered the rules of ${where} with HTTP ${status}${said === undefined ? "" : `: ${said}`}` };
  }
  const rules = z.array(Rule).safeParse(response.value.items);
  const notRules = { ok: false as const, error: `GitHub's answer for the rules of ${where} was not a list of rules` };
  if (!rules.success) return notRules;

  const requiredChecks: RequiredCheck[] = [];
  let requiredApprovals = 0;
  let methods: readonly (typeof METHODS)[number][] = METHODS;
  let mergeQueue = false;
  for (const rule of rules.data) {
    if (rule.type === "required_status_checks") {
      const parameters = ChecksParameters.safeParse(rule.parameters);
      if (!parameters.success) return notRules;
      for (const check of parameters.data.required_status_checks) {
        requiredChecks.push(check.integration_id === undefined ? { context: check.context } : { context: check.context, integrationId: check.integration_id });
      }
    } else if (rule.type === "pull_request") {
      const parameters = PullRequestParameters.safeParse(rule.parameters);
      if (!parameters.success) return notRules;
      // Several rulesets on one branch: the strictest one is what a merge meets.
      requiredApprovals = Math.max(requiredApprovals, parameters.data.required_approving_review_count);
      const allowed = parameters.data.allowed_merge_methods;
      if (allowed !== undefined) methods = methods.filter((method) => allowed.includes(method));
    } else if (rule.type === "required_linear_history") {
      methods = methods.filter((method) => method !== "merge");
    } else if (rule.type === "merge_queue") {
      mergeQueue = true;
    }
  }
  return {
    ok: true,
    value: {
      requiredChecks,
      requiredApprovals,
      ...(methods.length === METHODS.length ? {} : { methods }),
      ...(mergeQueue ? { mergeQueue } : {}),
    },
  };
}
