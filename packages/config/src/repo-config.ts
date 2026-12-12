import { TDD_ENFORCEMENT } from "@greenwright/policy";
import { z } from "zod";
import type { ConfigResult } from "./result.js";
import { positiveAmount, positiveInteger } from "./values.js";
import { parseYamlWith } from "./parse.js";

/** How test results can be read; JUnit is the default (ADR-0008). */
export const TDD_REPORTS = ["junit", "exit-code"] as const;

/** One argument of a command: not empty, on one line, of a sensible length. */
const argument = z
  .string()
  .min(1)
  .max(1000)
  .refine((value) => !/[\0\r\n]/.test(value), "an argument may not contain a line break or a NUL character");

/**
 * Version 1 of .greenwright/config.yml, as far as security settings go.
 * Every object is strict: an unknown key is an error, so a typo can never
 * silently drop a setting. More sections are added as packages need them.
 */
/** The reviewers when the repository names none (Section 5.5): two lenses on the reviewer's model. */
export const DEFAULT_REVIEWERS: readonly { readonly name: string; readonly focus: readonly string[] }[] = [
  { name: "correctness", focus: ["correctness", "security"] },
  { name: "tests", focus: ["tests", "maintainability"] },
];

/** How many rounds of review fixes a build may take, unless the repository says fewer (Section 7.3). */
export const DEFAULT_MAX_FIX_ROUNDS = 3;

/**
 * A reviewer: a plain name, which becomes its check run's name
 * ("greenwright / review: <name>") and so what a ruleset requires, and the
 * focus put into its fixed instructions.
 */
const Reviewer = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/, "a reviewer's name is lower-case letters, digits and dashes"),
  focus: z
    .array(z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} -]{0,39}$/u, "a focus is a few plain words"))
    .min(1)
    .max(8),
});

export const RepoConfigSchema = z.strictObject({
  version: z.literal(1),
  budgets: z
    .strictObject({
      max_tokens_per_issue: positiveInteger.optional(),
      max_cost_usd_per_issue: positiveAmount.optional(),
      max_runtime_minutes: positiveInteger.optional(),
    })
    .optional(),
  gates: z
    .strictObject({
      spec_approval: z.boolean().optional(),
    })
    .optional(),
  tdd: z
    .strictObject({
      enforce: z.enum(TDD_ENFORCEMENT).optional(),
      // How test results are read (ADR-0008): from a JUnit report, which
      // names each failing test, or from the exit code alone.
      report: z.enum(TDD_REPORTS).optional(),
      // Which files are tests (globs, as policy.protected_paths): a red
      // commit must change one, a green or refactor commit none (Section 6.1).
      test_paths: z.array(z.string().min(1).max(200)).min(1).max(50).optional(),
      // How many production lines a red commit may add as declaration-only
      // stubs (ADR-0011); 0 allows none.
      max_stub_lines: z.number().int().min(0).max(1000).optional(),
      // Whether the builder gets a refactor phase after each green commit
      // (Section 6.1); on unless set to false.
      refactor: z.boolean().optional(),
    })
    .optional(),
  review: z
    .strictObject({
      reviewers: z
        .array(Reviewer)
        .min(1)
        .max(4)
        .refine((reviewers) => new Set(reviewers.map((reviewer) => reviewer.name)).size === reviewers.length, "two reviewers have the same name")
        .optional(),
      max_fix_rounds: z.number().int().min(1).max(10).optional(),
    })
    .optional(),
  policy: z
    .strictObject({
      protected_paths: z.array(z.string().min(1)).optional(),
    })
    .optional(),
  commands: z
    .strictObject({
      // An argument list, run without a shell (ADR-0016): nothing in it can
      // be read as shell syntax, and a line break or NUL is refused, since it
      // could make a log line or a status comment say something else.
      test: z.array(argument).min(1).max(64).optional(),
    })
    .optional(),
});

/** The TypeScript type of a valid repo config, derived from the schema. */
export type RepoConfig = z.infer<typeof RepoConfigSchema>;

/**
 * Reads the text of .greenwright/config.yml and validates it.
 * Never throws: every outcome is a ConfigResult.
 *
 * Stub: refuses every file.
 */
/**
 * Reads the text of .greenwright/config.yml and validates it.
 * Never throws: every outcome is a ConfigResult.
 */
   export function parseRepoConfig(text: string): ConfigResult<RepoConfig> {
     return parseYamlWith(RepoConfigSchema, text);
   }