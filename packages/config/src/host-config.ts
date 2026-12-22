import { TDD_ENFORCEMENT, type Limits } from "@greenwright/policy";
import { z } from "zod";
import { parseYamlWith } from "./parse.js";
import type { ConfigResult } from "./result.js";
import { positiveAmount, positiveInteger } from "./values.js";

/** The model providers Greenwright can talk to (Section 10 of the architecture). */
export const PROVIDERS = ["anthropic", "openai", "gemini", "openai-compatible"] as const;

/** "owner/name", in the characters GitHub allows for account and repository names. */
const RepoName = z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, 'expected a repository as "owner/name"');

/** Whether `repo` is a repository name as the host config takes one. */
export function isRepoName(repo: string): boolean {
  return RepoName.safeParse(repo).success;
}

/** What the host allows for one repository. */
const RepoSettings = z.strictObject({
  allowed_providers: z.array(z.enum(PROVIDERS)),
});

/** A model's name as providers write it, e.g. "claude-haiku-5-5". */
const ModelName = z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/, "expected a model name (letters, digits, '.', '_', ':' and '-')");

/** Prices in US dollars per million tokens. */
const Prices = z.strictObject({
  input: positiveAmount,
  output: positiveAmount,
  /** Where a provider has several cache-write prices, the highest. */
  cache_write: positiveAmount,
  cache_read: positiveAmount,
});

/** What the host knows about one model: who serves it and what it costs. */
const ModelSettings = z
  .strictObject({
    provider: z.enum(PROVIDERS),
    prices: Prices,
    /** Higher prices for the whole request once a prompt is longer than a threshold. */
    long_context: Prices.extend({ above_input_tokens: positiveInteger }).optional(),
  })
  .superRefine((model, context) => {
    // A long-context price below the normal one is almost certainly a typo,
    // and it would make long prompts look cheaper than they are.
    if (model.long_context === undefined) {
      return;
    }
    for (const kind of ["input", "output", "cache_write", "cache_read"] as const) {
      if (model.long_context[kind] < model.prices[kind]) {
        context.addIssue({
          code: "custom",
          path: ["long_context", kind],
          message: `the long-context ${kind} price is lower than the normal one`,
        });
      }
    }
  });

/** A container image pinned by digest: "name@sha256:" and 64 hexadecimal digits (the same rule as the sandbox's). */
const PINNED_IMAGE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*@sha256:[0-9a-f]{64}$/;
/** The agents that talk to a model, as they are named in the host config. */
export const AGENTS = ["intake", "spec_writer", "planner", "builder", "reviewer"] as const;
export type AgentName = (typeof AGENTS)[number];
/** What the host config says about one agent: the model it uses. */
const AgentSettings = z.strictObject({ model: ModelName });

/**
 * Version 1 of ~/.greenwright/config.yml, as far as security settings go.
 * Unlike the repo config, every section is required and nothing has a
 * default: the host config is the ceiling for every repository, so each
 * value in it is written down on purpose (`greenwright init` writes them all).
 */
export const HostConfigSchema = z
  .strictObject({
    version: z.literal(1),
    github: z.strictObject({
      app_id: positiveInteger,
      /** The App's client ID, from the manifest exchange; optional, for Apps made before Greenwright kept it. */
      client_id: z
        .string()
        .regex(/^Iv[A-Za-z0-9.-]{2,62}$/, "must be the App's client ID, which starts with Iv")
        .optional(),
      private_key_path: z.string().min(1),
    }),
    limits: z.strictObject({
      max_tokens_per_issue: positiveInteger,
      max_cost_usd_per_issue: positiveAmount,
      max_runtime_minutes: positiveInteger,
      /**
       * How many issues' agents run at once on this machine, across every
       * repository (ADR-0023). Optional, with a default, so a config written
       * before it existed stays valid.
       */
      max_concurrent_runs: positiveInteger.max(16).optional(),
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
    /**
     * The models this machine may use, with their prices. Optional, so a config
     * written before models existed stays valid; agents cannot run without it.
     */
    models: z.record(ModelName, ModelSettings).optional(),
    /**
     * The Node.js image both proxies run on (Section 8.4), pinned by digest so
     * it cannot change under the same name. Needed once every agent has a model.
     */
    proxies: z
      .strictObject({
        image: z.string().regex(PINNED_IMAGE, "must be an image pinned by digest, such as docker.io/library/node@sha256:<64 hexadecimal digits>"),
      })
      .optional(),
    /** Which model each agent uses; every model named here must be in `models`. */
    agents: z
      .strictObject(Object.fromEntries(AGENTS.map((agent) => [agent, AgentSettings.optional()])) as Record<AgentName, z.ZodOptional<typeof AgentSettings>>)
      .optional(),
    /**
     * The dashboard `start` serves, on this machine only (ADR-0024): there is
     * no key for another address, on purpose. Ports below 1024 need root.
     */
    dashboard: z.strictObject({ enabled: z.boolean().optional(), port: z.number().int().min(1024).max(65_535).optional() }).optional(),
    // Emptying the list by hand leaves "repos:" with nothing under it, which
    // YAML reads as null: that is no repositories, as {} is.
    repos: z
      .preprocess((repos) => (repos === null ? {} : repos), z.record(RepoName, RepoSettings))
      .superRefine((repos, context) => {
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
  })
  .superRefine((config, context) => {
    // An agent can only use a model the host has prices for.
    for (const [agent, settings] of Object.entries(config.agents ?? {})) {
      if (settings !== undefined && !Object.hasOwn(config.models ?? {}, settings.model)) {
        context.addIssue({
          code: "custom",
          path: ["agents", agent, "model"],
          message: `the model ${settings.model} is not in the models section`,
        });
      }
    }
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
 * The prices of every model in the host config, for the model proxy. A model
 * that is not listed has no price, and the proxy refuses it.
 */
export function modelPricesFrom(config: HostConfig): Record<string, ModelPriceTable> {
  // Object.fromEntries defines each name as the table's own property, so even
  // a model called "__proto__" can never change what the table inherits.
  return Object.fromEntries(
    Object.entries(config.models ?? {}).map(([name, model]): [string, ModelPriceTable] => {
      const base = {
        inputPerMillion: model.prices.input,
        outputPerMillion: model.prices.output,
        cacheWritePerMillion: model.prices.cache_write,
        cacheReadPerMillion: model.prices.cache_read,
      };
      const long = model.long_context;
      if (long === undefined) {
        return [name, base];
      }
      return [
        name,
        {
          ...base,
          longContext: {
            aboveInputTokens: long.above_input_tokens,
            inputPerMillion: long.input,
            outputPerMillion: long.output,
            cacheWritePerMillion: long.cache_write,
            cacheReadPerMillion: long.cache_read,
          },
        },
      ];
    }),
  );
}

/** The model an agent uses, and who serves it. */
export interface AgentModel {
  readonly model: string;
  readonly provider: (typeof PROVIDERS)[number];
}

/** The port the dashboard listens on when the host config does not say. */
export const DEFAULT_DASHBOARD_PORT = 7333;

/** Whether `greenwright start` serves the dashboard, and on which port of this machine. */
export interface DashboardSettings {
  readonly enabled: boolean;
  readonly port: number;
}

/** The dashboard's settings in `config`: on, at the default port, unless it says otherwise. */
export function dashboardSettings(config: HostConfig): DashboardSettings {
  return { enabled: config.dashboard?.enabled ?? true, port: config.dashboard?.port ?? DEFAULT_DASHBOARD_PORT };
}

/** How many issues' agents may run at once on this machine when the host config does not say. */
export const DEFAULT_MAX_CONCURRENT_RUNS = 2;

/** How many issues' agents may run at once on this machine, across every repository it serves. */
export function maxConcurrentRuns(config: HostConfig): number {
  return config.limits.max_concurrent_runs ?? DEFAULT_MAX_CONCURRENT_RUNS;
}

/**
 * The model `agent` uses, if the repository allows its provider: the host
 * chooses models, and a repository's allowed_providers can still rule one out.
 * Never throws.
 */
export function agentModel(config: HostConfig, agent: AgentName, allowedProviders: readonly string[]): ConfigResult<AgentModel> {
  const path = `agents.${agent}.model`;
  const model = config.agents?.[agent]?.model;
  if (model === undefined) {
    return { ok: false, errors: [{ path, message: `no model is configured for the ${agent} agent` }] };
  }
  // The schema makes sure every agent's model is listed; Object.hasOwn keeps
  // that true even for a config built some other way.
  const settings = config.models !== undefined && Object.hasOwn(config.models, model) ? config.models[model] : undefined;
  if (settings === undefined) {
    return { ok: false, errors: [{ path, message: `the model ${model} is not in the models section` }] };
  }
  if (!allowedProviders.includes(settings.provider)) {
    return {
      ok: false,
      errors: [{ path, message: `the ${agent} agent's model ${model} is served by ${settings.provider}, which this repository does not allow` }],
    };
  }
  return { ok: true, value: { model, provider: settings.provider } };
}

/**
 * Whether every agent has a model: then watch runs the agents through the
 * model proxy (Section 8.4); until then, it runs the stand-ins without it.
 */
export function agentsReady(config: HostConfig): boolean {
  return AGENTS.every((agent) => config.agents?.[agent] !== undefined);
}
/**
 * What names the App in its JWTs: its client ID when the config has one,
 * as GitHub recommends, or else its App ID, which GitHub still accepts.
 */
export function appIssuer(github: HostConfig["github"]): number | string {
  return github.client_id ?? github.app_id;
}
