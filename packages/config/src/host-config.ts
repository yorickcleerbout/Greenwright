import { TDD_ENFORCEMENT } from "@greenwright/policy";
import { z } from "zod";
import { parseYamlWith } from "./parse.js";
import type { ConfigResult } from "./result.js";
import { positiveAmount, positiveInteger } from "./values.js";

/** The model providers Greenwright can talk to (Section 10 of the architecture). */
export const PROVIDERS = ["anthropic", "openai", "gemini", "openai-compatible"] as const;

/** "owner/name", in the characters GitHub allows for account and repository names. */
const RepoName = z
  .string()
  .regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, 'expected a repository as "owner/name"');

/** What the host allows for one repository. */
const RepoSettings = z.strictObject({
  allowed_providers: z.array(z.enum(PROVIDERS)),
});

/**
 * Version 1 of ~/.greenwright/config.yml, as far as security settings go.
 * Unlike the repo config, every section is required and nothing has a
 * default: the host config is the ceiling for every repository, so each
 * value in it is written down on purpose (`greenwright init` writes them all).
 */
export const HostConfigSchema = z.strictObject({
  version: z.literal(1),
  github: z.strictObject({
    app_id: positiveInteger,
    private_key_path: z.string().min(1),
  }),
  limits: z.strictObject({
    max_tokens_per_issue: positiveInteger,
    max_cost_usd_per_issue: positiveAmount,
    max_runtime_minutes: positiveInteger,
  }),
  gates: z.strictObject({
    spec_approval: z.boolean(),
  }),
  tdd: z.strictObject({
    enforce: z.enum(TDD_ENFORCEMENT),
  }),
  policy: z.strictObject({
    protected_paths: z.array(z.string().min(1)),
  }),
  repos: z.record(RepoName, RepoSettings),
});

/** The TypeScript type of a valid host config, derived from the schema. */
export type HostConfig = z.infer<typeof HostConfigSchema>;

/**
 * Reads the text of ~/.greenwright/config.yml and validates it.
 * Never throws: every outcome is a ConfigResult.
 *
 * Stub: refuses every file.
 */
export function parseHostConfig(_text: string): ConfigResult<HostConfig> {
  return { ok: false, errors: [{ path: "", message: "not implemented yet" }] };
}