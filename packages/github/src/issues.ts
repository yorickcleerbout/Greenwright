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

/**
 * Lists the open issues labelled `label` in `repo`.
 *
 * Stub: refuses.
 */
export async function listLabelledIssues(
  _token: string,
  _repo: RepoRef,
  _label: string,
  _etag: string | undefined,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<IssueList>> {
  return { ok: false, error: "not implemented yet" };
}