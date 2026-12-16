// What changed between two lists of labelled issues.
import type { LabelledIssue } from "@greenwright/github";

/** Issues that got the label, and issues that lost it (or were closed). */
export interface IssueChanges {
  readonly added: readonly LabelledIssue[];
  readonly removed: readonly LabelledIssue[];
}

/**
 * Compares the issues labelled before with the issues labelled now. Issues
 * are matched by number, not by title: a renamed issue is the same issue.
 */
export function compareIssues(before: readonly LabelledIssue[], after: readonly LabelledIssue[]): IssueChanges {
  const beforeNumbers = new Set(before.map((issue) => issue.number));
  const afterNumbers = new Set(after.map((issue) => issue.number));
  return {
    added: after.filter((issue) => !beforeNumbers.has(issue.number)),
    removed: before.filter((issue) => !afterNumbers.has(issue.number)),
  };
}
