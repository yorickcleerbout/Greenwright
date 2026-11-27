// One issue, as intake reads it: its title and body, written by whoever
// opened it, so untrusted text that only ever reaches a model as data.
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

/**
 * Reads issue `number` of `repo`.
 *
 * Stub: reads nothing.
 */
export async function getIssue(_token: string, _repo: RepoRef, _number: number, _fetchImpl: typeof fetch = fetch): Promise<Result<Issue>> {
  return { ok: false, error: "not implemented yet" };
}