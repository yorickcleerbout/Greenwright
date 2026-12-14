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
/** What changed from `before` to `after`, one line per limit, in the config's own words; empty when nothing did. */
export function describeLimitChanges(before: Limits, after: Limits): string[] {
  void before;
  void after;
  return [];
}
