// `greenwright repo add <owner/name>`: gets a repository ready for Greenwright.
// If it has a .greenwright/config.yml, the file is checked; if not, the safe
// default is proposed as a pull request for a maintainer to review and merge.
import type { RepoRef } from "@greenwright/github";
import type { CheckDeps } from "./check.js";

/**
 * Runs `greenwright repo add` for `repo`; returns the exit code.
 *
 * Stub: does nothing.
 */
export async function runRepoAdd(_deps: CheckDeps, _repo: RepoRef): Promise<number> {
  return 1;
}