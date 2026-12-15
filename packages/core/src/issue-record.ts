// Greenwright's record of an issue, kept out of sight in its status comment
// (findStatusRecord): what the store knows of the issue, so a lost store can
// be rebuilt from GitHub without repeating work that was paid for (ADR-0007).

import type { RestoredIssue } from "./store.js";

/**
 * The record of an issue as the status comment keeps it: base64url text.
 *
 * Stub: empty.
 */
export function encodeIssueRecord(issue: RestoredIssue): string {
  void issue;
  return "";
}

/**
 * The issue a record describes, or undefined when the text is not a record
 * this version of Greenwright can read. Never throws.
 *
 * Stub: reads nothing.
 */
export function decodeIssueRecord(text: string): RestoredIssue | undefined {
  void text;
  return undefined;
}
