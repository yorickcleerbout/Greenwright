// Installations: where the App is installed, and the short-lived tokens that
// let Greenwright act there. Every token is narrowed to one repository and to
// the permissions the task needs, and is checked before it is used.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { APP_PERMISSIONS } from "./manifest.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** An installation of the App on an account. */
export interface Installation {
  readonly id: number;
  /** The user or organization the App is installed on. */
  readonly account: string;
}

/**
 * Finds the App's installation that covers a repository.
 *
 * Stub: finds nothing.
 */
export async function getRepoInstallation(
  _jwt: string,
  _repo: RepoRef,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<Installation>> {
  return { ok: false, error: "not implemented yet" };
}