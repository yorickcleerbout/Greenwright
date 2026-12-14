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



const TokenSchema = z.object({
  // No length rule: GitHub's token format has changed before and may again.
  token: z.string().min(1),
  expires_at: z.iso.datetime(),
  permissions: z.record(z.string(), z.enum(["read", "write", "admin"])),
  repository_selection: z.enum(["all", "selected"]).optional(),
  repositories: z.array(z.object({ name: z.string() })).optional(),
});

/** read < write < admin: a level "covers" every level at or below it. */
const RANK = { read: 1, write: 2, admin: 3 } as const;

/**
 * Asks GitHub for an installation token that can only access `repo`, with
 * only `permissions`. Never throws, and never puts the token in a message.
 */
export async function createInstallationToken(
  jwt: string,
  installation: Installation,
  repo: RepoRef,
  permissions: TokenPermissions,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<InstallationToken>> {
  // Check the request before sending it: at least one permission (an empty
  // set would make GitHub grant everything the App has), and none beyond
  // what the App itself was given.
  const requested = Object.entries(permissions);
  if (requested.length === 0) {
    return { ok: false, error: "a token needs at least one permission" };
  }
  for (const [name, level] of requested) {
    // The types already say this, but permissions can come from config files:
    // checked at run time too, with hasOwn (Step 8) for the name, and an exact
    // match for the level. An unknown level would make RANK[level] undefined,
    // and every comparison with undefined is false, which would let it pass.
    if (!Object.hasOwn(APP_PERMISSIONS, name) || (level !== "read" && level !== "write")) {
      return { ok: false, error: `"${name}: ${String(level)}" is not a permission the App has` };
    }
    const granted = APP_PERMISSIONS[name as AppPermission];
    if (RANK[level] > RANK[granted]) {
      return { ok: false, error: `the App only has ${name}: ${granted}, so a token cannot have ${name}: ${level}` };
    }
  }

  const response = await callGitHub(fetchImpl, {
    method: "POST",
    path: `/app/installations/${installation.id}/access_tokens`,
    token: jwt,
    body: { repositories: [repo.name], permissions },
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status === 422) {
    return {
      ok: false,
      error: `GitHub refused the token request (HTTP 422): ${repo.owner}/${repo.name} may not be part of this installation`,
    };
  }
  if (response.value.status !== 201) {
    return { ok: false, error: `GitHub refused the token request (HTTP ${response.value.status})` };
  }

  const parsed = TokenSchema.safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer did not contain a token" };
  }
  const answer = parsed.data;

  // Trust, but verify: use the token only if it is exactly as narrow as asked.
  const repositories = answer.repositories ?? [];
  if (
    answer.repository_selection === "all" ||
    repositories.length !== 1 ||
    repositories[0]?.name.toLowerCase() !== repo.name.toLowerCase()
  ) {
    return refuseAndRevoke(answer.token, "GitHub granted a token for other repositories than asked; refusing to use it", fetchImpl);
  }
  for (const [name, level] of Object.entries(answer.permissions)) {
    // GitHub adds metadata: read to every token; it only describes the repository.
    const asked = name === "metadata" && level === "read" ? "read" : permissions[name as AppPermission];
    if (asked === undefined || RANK[level] > RANK[asked]) {
      return refuseAndRevoke(answer.token, `GitHub granted ${name}: ${level}, which was not asked for; refusing to use the token`, fetchImpl);
    }
  }

  return {
    ok: true,
    value: {
      token: answer.token,
      expiresAtMs: Date.parse(answer.expires_at),
      // Safe after the loop above: every name is one that was asked for (or
      // metadata), and no level is higher than asked.
      permissions: answer.permissions as TokenPermissions,
      repository: repo.name,
    },
  };
}

/**
 * Refuses a token broader than asked for, and revokes it at once with itself
 * (DELETE /installation/token): an unused token would otherwise stay valid
 * for its hour. The refusal stands whatever the revocation's answer; it never
 * names the token.
 */
async function refuseAndRevoke<T>(token: string, error: string, fetchImpl: typeof fetch): Promise<Result<T>> {
  await callGitHub(fetchImpl, { method: "DELETE", path: "/installation/token", token });
  return { ok: false, error };
}
