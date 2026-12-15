// Greenwright's record of an issue, kept out of sight in its status comment
// (findStatusRecord): what the store knows of the issue, so a lost store can
// be rebuilt from GitHub without repeating work that was paid for (ADR-0007).

import { IssueStateSchema } from "./state-schema.js";
import type { RestoredIssue } from "./store.js";
import { z } from "zod";

/** Millionths of a dollar in one dollar: money is kept whole, as the store keeps it. */
const MICRO = 1_000_000;

/**
 * Version 1 of the record. Strict: a key this version does not know means a
 * record it cannot read, never one it reads in part. Short keys, since the
 * record travels in every status comment.
 */
const RecordSchema = z.strictObject({
  v: z.literal(1),
  state: IssueStateSchema,
  cursor: z.strictObject({ afterId: z.number().int().nonnegative(), since: z.iso.datetime() }),
  usage: z.strictObject({ tokens: z.number().int().nonnegative(), microUsd: z.number().int().nonnegative() }),
});

/** The record of an issue as the status comment keeps it: base64url text, which can never end the HTML comment it sits in. */
export function encodeIssueRecord(issue: RestoredIssue): string {
  const record: z.input<typeof RecordSchema> = {
    v: 1,
    state: issue.state,
    cursor: { afterId: issue.commentCursor.afterId, since: issue.commentCursor.since },
    usage: { tokens: issue.usage.tokens, microUsd: Math.round(issue.usage.costUsd * MICRO) },
  };
  return Buffer.from(JSON.stringify(record), "utf8").toString("base64url");
}

/**
 * The issue a record describes, or undefined when the text is not a record
 * this version of Greenwright can read. Never throws.
 */
export function decodeIssueRecord(text: string): RestoredIssue | undefined {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
  const parsed = RecordSchema.safeParse(json);
  if (!parsed.success) return undefined;
  const { state, cursor, usage } = parsed.data;
  return { state, commentCursor: cursor, usage: { tokens: usage.tokens, costUsd: usage.microUsd / MICRO } };
}
