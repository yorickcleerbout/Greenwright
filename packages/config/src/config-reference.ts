// The configuration reference (docs/config-reference.md), generated from the
// schemas themselves, so the documentation can never list a key the parser
// refuses or miss one it accepts.
import type { z } from "zod";

/** One key of a config file, as the reference lists it. */
export interface ConfigField {
  /** Its path, e.g. "tdd.enforce", "models.<model>.provider" or "review.reviewers[].name". */
  readonly key: string;
  /** What it takes, in words: "true or false", "whole number above 0", "section". */
  readonly type: string;
  /** Whether its section must have it. */
  readonly required: boolean;
}

/**
 * Every key `schema` accepts, in the order the schema declares them, a
 * section before its keys.
 *
 * Stub: lists none.
 */
export function configFields(schema: z.ZodType): ConfigField[] {
  void schema;
  return [];
}
