// Reading back the issue's branch (ADR-0007): what an earlier build of the
// same spec pushed, so a retry can carry on from there instead of building
// everything again. Read through the API only, as data: the commits' messages
// (for their run trailers) and which files they changed against the base,
// and those files' contents, which the host writes into a clone of the base
// as plain files (ADR-0002: no git runs on what an agent wrote).
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The issue's branch as GitHub has it, compared with the base. */
export interface IssueBranch {
  readonly head: string;
  /** Whether the branch is the base with commits on top, and nothing else. */
  readonly ahead: boolean;
  /** Whether GitHub listed all of its commits and files (it stops at 250 commits and 300 files). */
  readonly complete: boolean;
  /** Its commits, oldest first. */
  readonly commits: readonly { readonly sha: string; readonly message: string }[];
  /** The files it changes against the base: written (or added), or removed. */
  readonly changed: readonly { readonly path: string; readonly removed: boolean }[];
}

/** A file as a commit has it. */
export interface CommittedFile {
  readonly path: string;
  readonly mode: "100644" | "100755";
  readonly content: string;
}

export async function readIssueBranch(token: string, repo: RepoRef, issue: number, base: string, fetchImpl: typeof fetch = fetch): Promise<Result<IssueBranch | undefined>> {
  return { ok: false, error: "not implemented" };
}

export async function readFilesAt(token: string, repo: RepoRef, commit: string, paths: readonly string[], fetchImpl: typeof fetch = fetch): Promise<Result<readonly CommittedFile[]>> {
  return { ok: false, error: "not implemented" };
}
