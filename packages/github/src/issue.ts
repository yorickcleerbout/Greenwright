// One issue, as intake reads it: its title and body, written by whoever
// opened it, so untrusted text that only ever reaches a model as data.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** An issue's content. */
export interface Issue {
  readonly number: number;
  /** Written by whoever opened the issue: untrusted text. */
  readonly title: string;
  /** Written by whoever opened the issue: untrusted text; "" when there is none. */
  readonly body: string;
  readonly author: string;
  readonly url: string;
}

const IssueSchema = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullable().optional(),
  html_url: z.url(),
  // null when the author's account was deleted.
  user: z.object({ login: z.string() }).nullable(),
  // Present only on pull requests, which GitHub also serves as issues.
  pull_request: z.unknown().optional(),
});

/** Reads issue `number` of `repo`. Never throws. */
export async function getIssue(token: string, repo: RepoRef, number: number, fetchImpl: typeof fetch = fetch): Promise<Result<Issue>> {
  const name = `${repo.owner}/${repo.name}#${number}`;
  const response = await callGitHub(fetchImpl, { method: "GET", path: `/repos/${repo.owner}/${repo.name}/issues/${number}`, token });
  if (!response.ok) {
    return response;
  }
  if (response.value.status !== 200) {
    return { ok: false, error: `GitHub answered the request for ${name} with HTTP ${response.value.status}` };
  }
  const parsed = IssueSchema.safeParse(response.value.body);
  if (!parsed.success) {
    return { ok: false, error: `GitHub's answer for ${name} was not an issue` };
  }
  if (parsed.data.pull_request !== undefined) {
    return { ok: false, error: `${name} is a pull request, not an issue` };
  }
  const { title, body, html_url: url, user } = parsed.data;
  return { ok: true, value: { number: parsed.data.number, title, body: body ?? "", author: user?.login ?? "ghost", url } };
}
