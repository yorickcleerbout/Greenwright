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

const InstallationSchema = z.object({
  id: z.number().int().positive(),
  account: z.object({ login: z.string().min(1) }),
});

/** Finds the App's installation that covers a repository. Never throws. */
export async function getRepoInstallation(
  jwt: string,
  repo: RepoRef,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<Installation>> {
  const response = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/installation`,
    token: jwt,
  });
  if (!response.ok) {
    return response;
  }

  const { status, body } = response.value;
  if (status === 404) {
    return { ok: false, error: `the App is not installed on ${repo.owner}/${repo.name}, or that repository does not exist` };
  }
  if (status !== 200) {
    return { ok: false, error: `GitHub answered the installation lookup with HTTP ${status}` };
  }

  const parsed = InstallationSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer did not describe an installation" };
  }
  return { ok: true, value: { id: parsed.data.id, account: parsed.data.account.login } };
}