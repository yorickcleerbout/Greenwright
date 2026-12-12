// When the model proxy tries a provider request again. Pure: no clock, no
// randomness of its own, never throws.

/** How the proxy retries the provider. */
export interface RetryPolicy {
  /** Retries after the first attempt. */
  readonly maxRetries: number;
  /** The first back-off; each next one doubles. */
  readonly baseDelayMs: number;
  /** No single wait is longer: a provider that asks for more is not waited for. */
  readonly maxDelayMs: number;
  /** No retry starts later than this after the first attempt started. */
  readonly windowMs: number;
}

/** What the provider answered, or that it could not be reached (status undefined). */
export interface ProviderFailure {
  readonly status?: number;
  /** The provider's retry-after header, when it sent one. */
  readonly retryAfter?: string | null;
  /** Anthropic's x-should-retry header, when it sent one. */
  readonly shouldRetry?: string | null;
}

export const PROVIDER_RETRIES: RetryPolicy = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0, windowMs: 0 };

/**
 * How long to wait before retry number `retry` (1 for the first), or
 * undefined when the failure is final. `elapsedMs` is the time since the
 * first attempt started; `random` is a number in [0, 1) for the jitter.
 */
export function retryDelay(failure: ProviderFailure, retry: number, elapsedMs: number, random: number, policy: RetryPolicy = PROVIDER_RETRIES): number | undefined {
  return undefined;
}
