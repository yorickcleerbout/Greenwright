// What a run has used through the model proxy, what a model costs, and
// whether a request still fits a run's budget (Section 9.1). Pure: the proxy
// keeps the numbers; these functions only decide.
import type { Grant } from "./run-tokens.js";

/** Prices in US dollars per million tokens of each kind. */
export interface TokenPrices {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  /** For cache writes; where a provider has several, the highest. */
  readonly cacheWritePerMillion: number;
  readonly cacheReadPerMillion: number;
}

/**
 * What a model costs. Some models cost more for long prompts: above
 * `longContext.aboveInputTokens` input tokens (cache reads and writes
 * included), the whole request is priced at the long-context prices.
 */
export interface ModelPrice extends TokenPrices {
  readonly longContext?: TokenPrices & { readonly aboveInputTokens: number };
}

/** The token counts a provider reports for one response. */
export interface ResponseUsage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly cache_creation_input_tokens?: number | null | undefined;
  readonly cache_read_input_tokens?: number | null | undefined;
}

/** What a run has used so far. */
export interface Usage {
  readonly tokens: number;
  readonly costUsd: number;
}

export const NO_USAGE: Usage = { tokens: 0, costUsd: 0 };

/** Whether a request may go out, or why not (with the HTTP status the proxy answers). */
export type Admission = { readonly ok: true } | { readonly ok: false; readonly status: number; readonly reason: string };

/**
 * What one response cost: every token the provider counted, each kind at its
 * own price, at the long-context prices when the prompt was long enough for
 * them; and how many new tokens it used (cache reads are not new). Missing or
 * null cache counts count as zero.
 */
export function chargeFor(price: ModelPrice, usage: ResponseUsage): Usage {
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const inputSide = usage.input_tokens + cacheWrite + cacheRead;
  const tier = price.longContext !== undefined && inputSide > price.longContext.aboveInputTokens ? price.longContext : price;
  // The token budget counts what is new: input, cache writes and output.
  // Cache reads are the conversation so far, which every turn resends and
  // which was counted when it was written; counting it again on every turn
  // would spend a 40-turn build's budget many times over. Their money is
  // still counted, at their own price.
  const tokens = usage.input_tokens + cacheWrite + usage.output_tokens;
  const costUsd =
    (usage.input_tokens * tier.inputPerMillion +
      usage.output_tokens * tier.outputPerMillion +
      cacheWrite * tier.cacheWritePerMillion +
      cacheRead * tier.cacheReadPerMillion) /
    1_000_000;
  return { tokens, costUsd };
}

/**
 * Whether a request for `model` that may produce up to `maxTokens` still
 * fits: the model is one the run may use, its price is known (a cost that
 * cannot be counted cannot be limited), money is left, and the most the
 * answer can add still fits the token budget.
 */
export function admit(
  grant: Grant,
  used: Usage,
  request: { readonly model: string; readonly maxTokens: number },
  prices: Readonly<Record<string, ModelPrice>>,
): Admission {
  if (!grant.models.includes(request.model)) {
    return { ok: false, status: 403, reason: `the ${grant.agent} agent may not use the model ${request.model}` };
  }
  if (!Object.hasOwn(prices, request.model)) {
    return { ok: false, status: 403, reason: `no price is known for the model ${request.model}, so its cost cannot be limited` };
  }
  if (!(used.costUsd < grant.budget.maxCostUsd)) {
    return { ok: false, status: 429, reason: `the run's budget of ${grant.budget.maxCostUsd} USD is spent` };
  }
  const tokensLeft = grant.budget.maxTokens - used.tokens;
  if (!(request.maxTokens <= tokensLeft)) {
    return { ok: false, status: 429, reason: `the run has ${Math.max(tokensLeft, 0)} tokens left, fewer than max_tokens ${request.maxTokens}` };
  }
  return { ok: true };
}
