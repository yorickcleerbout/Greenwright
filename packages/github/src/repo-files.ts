// Reading a repository: its default branch, and one file on a branch. Used to
// find .greenwright/config.yml before anything is proposed.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/**
 * The repository's default branch, such as "main".
 *
 * Stub: knows none.
 */
export async function getDefaultBranch(_token: string, _repo: RepoRef, _fetchImpl: typeof fetch = fetch): Promise<Result<string>> {
  return { ok: false, error: "not implemented yet" };
}

/**
 * The text of the file at `path` on `ref`, or undefined if there is no such file.
 *
 * Stub: reads nothing.
 */
export async function readRepoFile(
  _token: string,
  _repo: RepoRef,
  _path: string,
  _ref: string,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<string | undefined>> {
  return { ok: false, error: "not implemented yet" };
}