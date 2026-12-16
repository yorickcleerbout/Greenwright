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

/**
 * Four retries, 2 s doubling (with jitter: 1-2, 2-4, 4-8, 8-16 s), none
 * starting later than two minutes after the first attempt. Busy providers
 * (429, 529) usually clear within seconds; a failure after a long answer
 * (an attempt may take ten minutes) is past the window and is not retried,
 * so a sandbox never waits much longer than one answer.
 */
export const PROVIDER_RETRIES: RetryPolicy = { maxRetries: 4, baseDelayMs: 2000, maxDelayMs: 60_000, windowMs: 120_000 };

/**
 * The statuses that may work next time: a timeout, a rate limit, the
 * provider's own errors and Anthropic's "overloaded". Anything else in the
 * 4xx range means the request itself is wrong and would be again.
 */
const TRANSIENT = new Set([408, 429, 500, 502, 503, 504, 529]);

/**
 * How long to wait before retry number `retry` (1 for the first), or
 * undefined when the failure is final. `elapsedMs` is the time since the
 * first attempt started; `random` is a number in [0, 1) for the jitter.
 */
export function retryDelay(
  failure: ProviderFailure,
  retry: number,
  elapsedMs: number,
  random: number,
  policy: RetryPolicy = PROVIDER_RETRIES,
): number | undefined {
  // Anthropic says itself whether a retry can help; that wins over the status.
  const transient =
    failure.shouldRetry === "true" ? true : failure.shouldRetry === "false" ? false : failure.status === undefined || TRANSIENT.has(failure.status);
  if (!transient || retry < 1 || retry > policy.maxRetries) return undefined;

  // The provider's own wait, in seconds, when it gives one we can read;
  // otherwise exponential back-off with jitter, so retries from several
  // runs do not all arrive at once.
  const asked = readRetryAfter(failure.retryAfter);
  const delay = asked ?? Math.round(policy.baseDelayMs * 2 ** (retry - 1) * (0.5 + random / 2));
  if (delay > policy.maxDelayMs || elapsedMs + delay > policy.windowMs) return undefined;
  return delay;
}

/** A retry-after of seconds (whole or not) as milliseconds, or undefined when there is none to read. */
function readRetryAfter(value: string | null | undefined): number | undefined {
  if (value === undefined || value === null || !/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  return Math.round(Number(value.trim()) * 1000);
}
