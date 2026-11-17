// Who may start a run (Section 8.5): the trigger label counts only if the
// person who added it has triage permission or more on the repository.
// Anyone else's label, however it got there, is ignored.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { isGitHubLogin } from "./registration.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";


const IssueEvent = z.object({
  event: z.string(),
  // null when the account that acted was deleted.
  actor: z.object({ login: z.string() }).nullable(),
  label: z.object({ name: z.string() }).optional(),
});

/** One page of issue events; a full page means there may be more. */
const EVENTS_PER_PAGE = 100;

/**
 * The person who most recently added `label` to the issue: the one whose
 * action put the label there now. Never throws.
 */
export async function findLabelActor(
  token: string,
  repo: RepoRef,
  issue: number,
  label: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<string>> {
  const where = `${repo.owner}/${repo.name}#${issue}`;
  const response = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/issues/${issue}/events`,
    token,
    query: { per_page: String(EVENTS_PER_PAGE) },
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the event list for ${where} with HTTP ${response.value.status}` };
  }
  const parsed = z.array(IssueEvent).safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer for ${where} was not a list of events` };
  }

  // Events come oldest first, so a full page may not hold the newest ones.
  // Rather than guess who added the label, refuse: a person can re-add it.
  if (parsed.data.length >= EVENTS_PER_PAGE) {
    return { ok: false, error: `${where} has too many events to tell who added the label; remove and re-add it` };
  }

  // GitHub treats label names without regard to case.
  const wanted = label.toLowerCase();
  const added = parsed.data.filter((event) => event.event === "labeled" && event.label?.name.toLowerCase() === wanted);
  const latest = added.at(-1);
  if (latest === undefined) {
    return { ok: false, error: `nobody added the label "${label}" to ${where}` };
  }
  if (latest.actor === null) {
    return { ok: false, error: `the account that added the label to ${where} no longer exists` };
  }
  return { ok: true, value: latest.actor.login };
}

/** What someone may do in a repository, as far as starting runs is concerned. */
export interface RepoAccess {
  /** Triage permission or more: triage, write (push), maintain or admin. */
  readonly canTriage: boolean;
  /** Write permission or more: write (push), maintain or admin. */
  readonly canWrite: boolean;
  /** GitHub's name for their role, for messages ("triage", "write", a custom role...). */
  readonly role: string;
}


const PermissionAnswer = z.object({
  role_name: z.string(),
  user: z.object({
    permissions: z.object({
      triage: z.boolean().optional(),
      push: z.boolean().optional(),
      maintain: z.boolean().optional(),
      admin: z.boolean().optional(),
    }),
  }),
});

/**
 * What `login` may do in `repo`. Never throws.
 *
 * The answer's top-level "permission" field is NOT used: it only knows the
 * old levels (admin, write, read, none) and reports a triager as "read".
 * The per-capability flags in user.permissions say what someone can do.
 */
export async function getRepoAccess(
  token: string,
  repo: RepoRef,
  login: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<RepoAccess>> {
  // Only people have a repository role. App and bot accounts ("name[bot]")
  // and anything else that is not a GitHub user name never count.
  if (!isGitHubLogin(login)) {
        return { ok: true, value: { canTriage: false, canWrite: false, role: "not a person" } };
  }

  const response = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/collaborators/${login}/permission`,
    token,
  });
  if (!response.ok) {
    return response;
  }
  if (response.value.status === 404) {
    // Not a collaborator at all.
    return { ok: true, value: { canTriage: false, canWrite: false, role: "none" } };
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the permission check for ${login} with HTTP ${response.value.status}` };
  }

  const parsed = PermissionAnswer.safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer did not say what ${login} may do` };
  }
  const { triage, push, maintain, admin } = parsed.data.user.permissions;
  // `=== true`: a missing flag counts as "no", never as "yes".
  const canTriage = triage === true || push === true || maintain === true || admin === true;
  return { ok: true, value: { canTriage, canWrite: false, role: parsed.data.role_name } };
}

/** Whether a label may start a run, and who added it. */
export interface LabelTrust {
  readonly trusted: boolean;
  readonly actor: string;
  readonly role: string;
}

/**
 * Whether the trigger label on the issue was added by someone with triage
 * permission or more. Never throws; any doubt is an error, never "trusted".
 */
export async function checkLabelTrust(
  token: string,
  repo: RepoRef,
  issue: number,
  label: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<LabelTrust>> {
  const actor = await findLabelActor(token, repo, issue, label, fetchImpl);
  if (!actor.ok) {
    return actor;
  }
  const access = await getRepoAccess(token, repo, actor.value, fetchImpl);
  if (!access.ok) {
    return access;
  }
  return { ok: true, value: { trusted: access.value.canTriage, actor: actor.value, role: access.value.role } };
}