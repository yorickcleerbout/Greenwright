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
  /** GitHub's name for their role, for messages ("triage", "write", a custom role...). */
  readonly role: string;
}

/**
 * What `login` may do in `repo`.
 *
 * Stub: nobody may do anything.
 */
export async function getRepoAccess(
  _token: string,
  _repo: RepoRef,
  _login: string,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<RepoAccess>> {
  return { ok: false, error: "not implemented yet" };
}