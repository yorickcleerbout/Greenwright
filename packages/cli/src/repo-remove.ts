// `greenwright repo remove <owner/name>`: the opposite of `repo add` on this
// machine. It takes the repository out of the host config, the host's half
// of the double opt-in (Section 9.2), so `watch` refuses it from then on.
// Nothing on GitHub is touched, and nothing is deleted: the repository's own
// .greenwright/config.yml, its issues and pull requests, the App's access
// and the issues' records in the store all stay, so `repo add` brings it
// back as it was. Saying what stays is part of the command's answer.
import { DEFAULT_HOST_CONFIG_PATH, removeRepoFromHostConfig } from "@greenwright/config";
import type { RepoRef } from "@greenwright/github";
import type { CheckDeps } from "./check.js";

/** Takes `repo` off this machine's list; returns the exit code (0 also when it was not listed). */
export async function runRepoRemove(deps: Pick<CheckDeps, "home" | "print">, repo: RepoRef): Promise<number> {
  const fullName = `${repo.owner}/${repo.name}`;
  const removed = await removeRepoFromHostConfig(DEFAULT_HOST_CONFIG_PATH, fullName, { home: deps.home });
  if (!removed.ok) {
    for (const error of removed.errors) {
      deps.print(`✗ Host config: ${error.message}`);
    }
    return 1;
  }
  if (!removed.value.removed) {
    deps.print(`✓ ${fullName} is not listed in ${DEFAULT_HOST_CONFIG_PATH}: there is nothing to take out`);
    return 0;
  }
  deps.print(`✓ Took ${fullName} out of ${DEFAULT_HOST_CONFIG_PATH}: watch no longer works on it on this machine`);
  deps.print("  Left as they are: its .greenwright/config.yml, its issues and pull requests, and the App's access to it on GitHub");
  deps.print("  (to end that too, remove the repository from the App: GitHub → Settings → Applications → Configure).");
  return 0;
}
