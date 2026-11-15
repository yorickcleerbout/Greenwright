// What changed between two lists of labelled issues.
import type { LabelledIssue } from "@greenwright/github";

/** Issues that got the label, and issues that lost it (or were closed). */
export interface IssueChanges {
  readonly added: readonly LabelledIssue[];
  readonly removed: readonly LabelledIssue[];
}

/**
 * Compares the issues labelled before with the issues labelled now.
 *
 * Stub: reports no changes.
 */
export function compareIssues(_before: readonly LabelledIssue[], _after: readonly LabelledIssue[]): IssueChanges {
  return { added: [], removed: [] };
}