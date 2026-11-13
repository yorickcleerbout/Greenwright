import { TDD_ENFORCEMENT } from "@greenwright/policy";
import { parseDocument } from "yaml";
import { z } from "zod";
import type { ConfigResult } from "./result.js";

/** Config files are small; anything bigger is a mistake or an attack, and is not parsed at all. */
export const MAX_CONFIG_LENGTH = 65_536;

/** A whole, positive number, e.g. a token budget or a number of minutes. */
const positiveInteger = z.number().int().positive();

/**
 * Version 1 of .greenwright/config.yml, as far as security settings go.
 * Every object is strict: an unknown key is an error, so a typo can never
 * silently drop a setting. More sections are added as packages need them.
 */
export const RepoConfigSchema = z.strictObject({
  version: z.literal(1),
  budgets: z
    .strictObject({
      max_tokens_per_issue: positiveInteger.optional(),
      max_cost_usd_per_issue: z.number().positive().optional(),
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
    })
    .optional(),
  policy: z
    .strictObject({
      protected_paths: z.array(z.string().min(1)).optional(),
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
  // Check the size before doing any work on the text.
  if (text.length > MAX_CONFIG_LENGTH) {
    return {
      ok: false,
      errors: [{ path: "", message: `the file is larger than ${MAX_CONFIG_LENGTH} characters` }],
    };
  }

  const document = parseDocument(text);

  // The YAML parser recovers from mistakes and guesses what was meant. For
  // security settings a guess is not good enough: any YAML error rejects the file.
  if (document.errors.length > 0) {
    const errors = document.errors.map((error) => ({
      path: "",
      // Keep the first line ("... at line 2, column 1:"); the rest is a code excerpt.
      message: (error.message.split("\n")[0] ?? error.message).replace(/:$/, ""),
    }));
    return { ok: false, errors };
  }

  let data: unknown;
  try {
    // Anchors and aliases (&name, *name) are switched off entirely. A config file
    // never needs them, and they are how a few hundred bytes of YAML can expand
    // to gigabytes in memory ("billion laughs"). toJS throws when it meets one.
    data = document.toJS({ maxAliasCount: 0 });
  } catch {
    return {
      ok: false,
      errors: [{ path: "", message: "anchors and aliases (&name, *name) are not allowed in config files" }],
    };
  }

  const parsed = RepoConfigSchema.safeParse(data);
  if (!parsed.success) {
    const errors = parsed.error.issues.map((issue) => ({
      // A path like ["policy", "protected_paths", 0] becomes "policy.protected_paths.0".
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    return { ok: false, errors };
  }
  return { ok: true, value: parsed.data };
}