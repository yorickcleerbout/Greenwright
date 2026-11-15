// The issues Greenwright is asked to work on: open issues with the trigger
// label, fetched with a conditional request so that an unchanged repository
// costs nothing against GitHub's rate limit.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** An open issue with the trigger label. */
export interface LabelledIssue {
  readonly number: number;
  /** Written by whoever opened the issue: untrusted text. */
  readonly title: string;
  readonly url: string;
  readonly author: string;
}

/** Either the current list (with its ETag), or "nothing changed since that ETag". */
export type IssueList =
  | { readonly changed: true; readonly issues: readonly LabelledIssue[]; readonly etag?: string }
  | { readonly changed: false };


const IssueSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  html_url: z.url(),
  // null when the author's account was deleted.
  user: z.object({ login: z.string() }).nullable(),
  // Present only on pull requests, which GitHub's issue list includes too.
  pull_request: z.unknown().optional(),
});

/** GitHub's limit for label names. */
const MAX_LABEL_LENGTH = 50;

/**
 * Whether `label` can be used to list issues: not empty, within GitHub's
 * length limit, and without a comma (GitHub reads the labels parameter as a
 * comma-separated list, so a comma would silently turn one label into two).
 */
export function isLabelName(label: string): boolean {
  return label.length > 0 && label.length <= MAX_LABEL_LENGTH && !label.includes(",");
}

/**
 * Lists the open issues labelled `label` in `repo`, oldest first. With the
 * ETag from the previous call, GitHub answers "unchanged" when nothing
 * changed, and that answer does not count against the rate limit.
 * Reads the first 100 issues; more than that is out of scope for now.
 */
export async function listLabelledIssues(
  token: string,
  repo: RepoRef,
  label: string,
  etag: string | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<IssueList>> {

  if (!isLabelName(label)) {
    return { ok: false, error: `"${label}" cannot be used as a label name` };
  }

  const response = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/issues`,
    token,
    query: { labels: label, state: "open", sort: "created", direction: "asc", per_page: "100" },
    ...(etag === undefined ? {} : { ifNoneMatch: etag }),
  });
  if (!response.ok) {
    return response;
  }

  const { status, body } = response.value;
  if (status === 304) {
    return { ok: true, value: { changed: false } };
  }
  if (status !== 200) {
    return { ok: false, error: `GitHub answered the issue list for ${repo.owner}/${repo.name} with HTTP ${status}` };
  }

  const parsed = z.array(IssueSchema).safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: "GitHub's answer was not a list of issues" };
  }

  const issues = parsed.data
    .filter((item) => item.pull_request === undefined)
    .map((item) => ({ number: item.number, title: item.title, url: item.html_url, author: item.user?.login ?? "ghost" }));
  const newEtag = response.value.etag;
  return { ok: true, value: { changed: true, issues, ...(newEtag === undefined ? {} : { etag: newEtag }) } };
}