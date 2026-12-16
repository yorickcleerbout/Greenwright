// A repository, as "owner/name", checked before it goes anywhere near a URL.
import { isGitHubLogin } from "./registration.js";
import type { Result } from "./result.js";

/** A repository on GitHub. */
export interface RepoRef {
  readonly owner: string;
  readonly name: string;
}

/** GitHub's rules for repository names: letters, digits, ".", "_" and "-", at most 100 characters. */
const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** Reads "owner/name". Never throws. */
export function parseRepo(text: string): Result<RepoRef> {
  const [owner = "", name = "", ...extra] = text.split("/");
  // "." and ".." match the character rules but are path segments, not names.
  if (extra.length > 0 || !isGitHubLogin(owner) || !REPO_NAME.test(name) || name === "." || name === "..") {
    return { ok: false, error: `"${text}" is not a repository as "owner/name"` };
  }
  return { ok: true, value: { owner, name } };
}
