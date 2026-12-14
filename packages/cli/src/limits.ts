// The limits that apply to one repository: the host's (Section 9.1), tightened
// by the repository's own .greenwright/config.yml. Both halves of the double
// opt-in must be there: the host lists the repository, and the repository has
// a config. Without either, Greenwright does nothing for it.
import { hostLimitsFor, parseRepoConfig, repoConfigToLayer, type HostConfig } from "@greenwright/config";
import { mergeLimits, type Limits, type MergeResult } from "@greenwright/policy";

/** The merged limits, or why there are none. */
export type RepoLimits = { readonly ok: true; readonly value: MergeResult } | { readonly ok: false; readonly error: string };

/**
 * The limits for `repo`, from the host config and the text of the
 * repository's config (undefined when it has none). Never throws.
 */
export function repoLimits(host: HostConfig, repo: string, repoConfigText: string | undefined): RepoLimits {
  const hostLimits = hostLimitsFor(host, repo);
  if (hostLimits === undefined) {
    return { ok: false, error: `${repo} is not listed in ~/.greenwright/config.yml; run greenwright repo add ${repo}` };
  }
  if (repoConfigText === undefined) {
    return {
      ok: false,
      error: `${repo} has no .greenwright/config.yml on its default branch; run greenwright repo add ${repo} and merge the pull request`,
    };
  }
  const parsed = parseRepoConfig(repoConfigText);
  if (!parsed.ok) {
    const problems = parsed.errors.map((error) => (error.path === "" ? error.message : `${error.path}: ${error.message}`));
    return { ok: false, error: `the .greenwright/config.yml of ${repo} is not valid (${problems.join("; ")})` };
  }
  return { ok: true, value: mergeLimits(hostLimits, [repoConfigToLayer(parsed.value)]) };
}
/**
 * What changed from `before` to `after`, one line per limit, in the config's
 * own words; empty when nothing did. Lists compare as sets: their order means
 * nothing. Watch prints this when the repository's config changes.
 */
export function describeLimitChanges(before: Limits, after: Limits): string[] {
  const count = (value: number) => value.toLocaleString("en-US");
  const money = (value: number) => `$${value.toFixed(2)}`;
  const onOff = (value: boolean) => (value ? "on" : "off");
  const list = (values: readonly string[]) => (values.length === 0 ? "none" : values.join(", "));
  const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

  const lines: string[] = [];
  const compare = <T>(name: string, from: T, to: T, show: (value: T) => string, same = (a: T, b: T) => a === b) => {
    if (!same(from, to)) lines.push(`${name}: ${show(from)} → ${show(to)}`);
  };
  compare("max_tokens_per_issue", before.maxTokensPerIssue, after.maxTokensPerIssue, count);
  compare("max_cost_usd_per_issue", before.maxCostUsdPerIssue, after.maxCostUsdPerIssue, money);
  compare("max_runtime_minutes", before.maxRuntimeMinutes, after.maxRuntimeMinutes, count);
  compare("spec approval", before.specApproval, after.specApproval, onOff);
  compare("tdd.enforce", before.tddEnforce, after.tddEnforce, String);
  compare("allowed providers", before.allowedProviders, after.allowedProviders, list, sameSet);
  compare("protected paths", before.protectedPaths, after.protectedPaths, list, sameSet);
  return lines;
}
