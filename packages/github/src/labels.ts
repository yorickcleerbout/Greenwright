// Labels: the ones Greenwright creates in a repository, and the one of a
// family (its state labels, ADR-0023) an issue carries. Only labels of the
// family are ever removed; every other label is left alone.
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** A label as Greenwright creates it: its name, colour (six hex digits, no #) and description. */
export interface LabelSpec {
  readonly name: string;
  readonly color: string;
  readonly description: string;
}

/** Creates `labels` in `repo`; a label that exists already counts as done. The token needs issues: write. Never throws. */
export async function createLabels(
  token: string,
  repo: RepoRef,
  labels: readonly LabelSpec[],
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly created: readonly string[] }>> {
  return { ok: false, error: "" };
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
  return { ok: false, error: "" };
}
