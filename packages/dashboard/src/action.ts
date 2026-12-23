// What the page asks for a run (ADR-0024), read from a request's body. It is
// checked to the letter: exactly one of the five actions with exactly its own
// fields, the spec by its whole hash and a commit by its own.
import type { IncomingMessage } from "node:http";
import type { RunAction } from "@greenwright/core";

/** The most a body may hold: the longest notes for a revision, and room to spare. */
export const MAX_BODY_BYTES = 16 * 1024;

/** A spec's whole hash: the page has it, so there is no reason to take less. */
const SPEC_HASH = /^[0-9a-f]{64}$/;

/** A commit's whole hash, SHA-1 or SHA-256. */
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The body of `request` as text, or undefined when it is longer than allowed; what is too much is read and dropped. */
export async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size <= MAX_BODY_BYTES) parts.push(part);
  }
  return size > MAX_BODY_BYTES ? undefined : Buffer.concat(parts).toString("utf8");
}

/** The action `text` asks for, or undefined when it is not one. */
export function parseAction(text: string): RunAction | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, specHash, notes, headSha, ...others } = value as Record<string, unknown>;
  if (Object.keys(others).length > 0) return undefined;
  const hasHash = typeof specHash === "string" && SPEC_HASH.test(specHash);
  if (kind === "merge") {
    return typeof headSha === "string" && COMMIT.test(headSha) && specHash === undefined && notes === undefined ? { kind, headSha } : undefined;
  }
  if (headSha !== undefined) return undefined;
  switch (kind) {
    case "approve":
      return hasHash && notes === undefined ? { kind, specHash } : undefined;
    case "revise":
      return hasHash && typeof notes === "string" ? { kind, specHash, notes } : undefined;
    case "retry":
    case "cancel":
      return specHash === undefined && notes === undefined ? { kind } : undefined;
    default:
      return undefined;
  }
}
