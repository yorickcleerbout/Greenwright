// Labels: the ones Greenwright creates in a repository, and the one of a
// family (its state labels, ADR-0023) an issue carries. Only labels of the
// family are ever removed; every other label is left alone.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { isLabelName } from "./issues.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** A label as Greenwright creates it: its name, colour (six hex digits, no #) and description. */
export interface LabelSpec {
  readonly name: string;
  readonly color: string;
  readonly description: string;
}

/** An issue's labels, as GitHub lists them: only the names matter here. */
const IssueLabels = z.array(z.object({ name: z.string() }));

/** GitHub's answer when a label exists already: 422, with this error code. */
const AlreadyExists = z.object({ errors: z.array(z.object({ code: z.string() })) });

/** Creates `labels` in `repo`; a label that exists already counts as done. The token needs issues: write. Never throws. */
export async function createLabels(
  token: string,
  repo: RepoRef,
  labels: readonly LabelSpec[],
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly created: readonly string[] }>> {
  const created: string[] = [];
  for (const label of labels) {
    const response = await callGitHub(fetchImpl, { method: "POST", path: `/repos/${repo.owner}/${repo.name}/labels`, token, body: label });
    if (!response.ok) {
      return response;
    }
    const { status, body } = response.value;
    if (status === 201) {
      created.push(label.name);
      continue;
    }
    const exists = status === 422 && AlreadyExists.safeParse(body).data?.errors.some((error) => error.code === "already_exists") === true;
    if (!exists) {
      return { ok: false, error: `GitHub refused to create the label ${label.name} in ${repo.owner}/${repo.name} (HTTP ${status})` };
    }
  }
  return { ok: true, value: { created } };
}

/** What an issue's labels of one family should be: `wanted`, or none of them. */
export interface LabelChoice {
  readonly wanted: string | undefined;
  readonly family: readonly string[];
}

/**
 * Gives the issue `choice.wanted` and removes the family's other labels.
 * The token needs issues: write. Never throws.
 */
export async function setIssueLabel(
  token: string,
  repo: RepoRef,
  issue: number,
  choice: LabelChoice,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly added: string | undefined; readonly removed: readonly string[] }>> {
  const where = `${repo.owner}/${repo.name}#${issue}`;
  if (choice.wanted !== undefined && !choice.family.includes(choice.wanted)) {
    return { ok: false, error: `${choice.wanted} is not one of the labels it may set` };
  }
  if (!Number.isSafeInteger(issue) || issue <= 0 || !choice.family.every(isLabelName)) {
    return { ok: false, error: `cannot set the labels of ${where}` };
  }
  const path = `/repos/${repo.owner}/${repo.name}/issues/${issue}/labels`;
  // One page of 100: GitHub allows no more labels on one issue.
  const listed = await callGitHub(fetchImpl, { method: "GET", path, token, query: { per_page: "100" } });
  if (!listed.ok) {
    return listed;
  }
  const names = listed.value.status === 200 ? IssueLabels.safeParse(listed.value.body).data?.map((label) => label.name) : undefined;
  if (names === undefined) {
    return { ok: false, error: `GitHub did not list the labels of ${where} (HTTP ${listed.value.status})` };
  }

  // Only the family's labels are removed; everyone else's labels stay.
  const removed = names.filter((name) => choice.family.includes(name) && name !== choice.wanted);
  for (const name of removed) {
    const response = await callGitHub(fetchImpl, { method: "DELETE", path: `${path}/${name}`, token });
    if (!response.ok) {
      return response;
    }
    // 404: someone removed it meanwhile, which is what was wanted.
    if (response.value.status !== 200 && response.value.status !== 404) {
      return { ok: false, error: `GitHub refused to remove the label ${name} from ${where} (HTTP ${response.value.status})` };
    }
  }

  if (choice.wanted === undefined || names.includes(choice.wanted)) {
    return { ok: true, value: { added: undefined, removed } };
  }
  const added = await callGitHub(fetchImpl, { method: "POST", path, token, body: { labels: [choice.wanted] } });
  if (!added.ok) {
    return added;
  }
  if (added.value.status !== 200) {
    return { ok: false, error: `GitHub refused to add the label ${choice.wanted} to ${where} (HTTP ${added.value.status})` };
  }
  return { ok: true, value: { added: choice.wanted, removed } };
}
