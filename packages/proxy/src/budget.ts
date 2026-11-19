// What a run has used through the model proxy, what a model costs, and
// whether a request still fits a run's budget (Section 9.1). Pure: the proxy
// keeps the numbers; these functions only decide.
import type { Grant } from "./run-tokens.js";

/** What a model costs, in US dollars per million tokens of each kind. */
export interface ModelPrice {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheWritePerMillion: number;
  readonly cacheReadPerMillion: number;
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
 * What one response cost.
 *
 * Stub: nothing costs anything.
 */
export function chargeFor(_price: ModelPrice, _usage: ResponseUsage): Usage {
  return NO_USAGE;
}

/**
 * Whether a request for `model` that may produce up to `maxTokens` still fits.
 *
 * Stub: nothing fits.
 */
export function admit(
  _grant: Grant,
  _used: Usage,
  _request: { readonly model: string; readonly maxTokens: number },
  _prices: Readonly<Record<string, ModelPrice>>,
): Admission {
  return { ok: false, status: 403, reason: "not implemented yet" };
}