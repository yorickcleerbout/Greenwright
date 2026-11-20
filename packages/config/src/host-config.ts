import { TDD_ENFORCEMENT, type Limits } from "@greenwright/policy";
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
  repos: z.record(RepoName, RepoSettings).superRefine((repos, context) => {
    // GitHub ignores case in repository names. Two entries that differ only in
    // case would make it unclear which settings apply, so that is an error.
    const seen = new Set<string>();
    for (const name of Object.keys(repos)) {
      const key = name.toLowerCase();
      if (seen.has(key)) {
        context.addIssue({
          code: "custom",
          path: [name],
          message: `"${name}" is listed twice (GitHub repository names ignore case)`,
        });
      }
      seen.add(key);
    }
  }),
});

/** The TypeScript type of a valid host config, derived from the schema. */
export type HostConfig = z.infer<typeof HostConfigSchema>;

/**
 * Reads the text of ~/.greenwright/config.yml and validates it.
 * Never throws: every outcome is a ConfigResult.
 *
 * Stub: refuses every file.
 */
export function parseHostConfig(text: string): ConfigResult<HostConfig> {
  return parseYamlWith(HostConfigSchema, text);
}


/**
 * The host's limits for one repository, as the starting point for mergeLimits.
 * Returns undefined for a repository the host does not list: Greenwright then
 * does nothing for it (the host's half of the double opt-in).
 *
 * Stub: lists no repository at all.
 */
export function hostLimitsFor(config: HostConfig, repo: string): Limits | undefined {
    // GitHub treats "Acme/Shop" and "acme/shop" as the same repository, so the
  // lookup ignores case. Object.entries only lists the object's own keys, so
  // names like "constructor" or "__proto__" can never match something inherited.
  const wanted = repo.toLowerCase();
  const settings = Object.entries(config.repos).find(([name]) => name.toLowerCase() === wanted)?.[1];
  if (settings === undefined) {
    return undefined;
  }

  return {
    maxTokensPerIssue: config.limits.max_tokens_per_issue,
    maxCostUsdPerIssue: config.limits.max_cost_usd_per_issue,
    maxRuntimeMinutes: config.limits.max_runtime_minutes,
    specApproval: config.gates.spec_approval,
    tddEnforce: config.tdd.enforce,
    allowedProviders: settings.allowed_providers,
    protectedPaths: config.policy.protected_paths,
  };
}


/** A model's prices, in the shape the model proxy counts with. */
export interface ModelPriceTable {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheWritePerMillion: number;
  readonly cacheReadPerMillion: number;
  readonly longContext?: {
    readonly aboveInputTokens: number;
    readonly inputPerMillion: number;
    readonly outputPerMillion: number;
    readonly cacheWritePerMillion: number;
    readonly cacheReadPerMillion: number;
  };
}

/**
 * The prices of every model in the host config, for the model proxy.
 *
 * Stub: knows no prices.
 */
export function modelPricesFrom(_config: HostConfig): Record<string, ModelPriceTable> {
  return {};
}