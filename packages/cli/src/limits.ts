// The limits that apply to one repository: the host's (Section 9.1), tightened
// by the repository's own .greenwright/config.yml. Both halves of the double
// opt-in must be there: the host lists the repository, and the repository has
// a config. Without either, Greenwright does nothing for it.
import { hostLimitsFor, parseRepoConfig, repoConfigToLayer, type HostConfig } from "@greenwright/config";
import { mergeLimits, type MergeResult } from "@greenwright/policy";

/** The merged limits, or why there are none. */
export type RepoLimits = { readonly ok: true; readonly value: MergeResult } | { readonly ok: false; readonly error: string };

/**
 * The limits for `repo`, from the host config and the text of the
 * repository's config (undefined when it has none).
 *
 * Stub: no limits for anyone.
 */
export function repoLimits(_host: HostConfig, _repo: string, _repoConfigText: string | undefined): RepoLimits {
  return { ok: false, error: "not implemented yet" };
}