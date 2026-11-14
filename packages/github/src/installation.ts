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


/** A permission the App has, e.g. "contents". */
export type AppPermission = keyof typeof APP_PERMISSIONS;

/** What a token may do with one permission. */
export type PermissionLevel = "read" | "write";

/** The permissions to put in a token: only what the task needs. */
export type TokenPermissions = { readonly [P in AppPermission]?: PermissionLevel };

/** An installation token, narrowed to one repository. */
export interface InstallationToken {
  /** The token itself. Never printed, logged or stored. */
  readonly token: string;
  /** When GitHub stops accepting it, in milliseconds since 1970. */
  readonly expiresAtMs: number;
  /** The permissions GitHub actually granted. */
  readonly permissions: TokenPermissions;
  /** The one repository it can access. */
  readonly repository: string;
}

/**
 * Asks GitHub for an installation token that can only access `repo`, with
 * only `permissions`.
 *
 * Stub: refuses.
 */
export async function createInstallationToken(
  _jwt: string,
  _installation: Installation,
  _repo: RepoRef,
  _permissions: TokenPermissions,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<InstallationToken>> {
  return { ok: false, error: "not implemented yet" };
}