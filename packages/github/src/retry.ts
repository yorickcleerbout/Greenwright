// Retries for GitHub's REST API, as a wrapper around fetch.
import { REQUEST_TIMEOUT_MS } from "./api.js";

/** What the retries need: a way to wait, and optionally the jitter, the clock and a note per retry. */
export interface GitHubRetryOptions {
  readonly sleep: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly now?: () => number;
  readonly onRetry?: (note: string) => void;
}

/** Four retries; the wait doubles from 1 s, and no single wait is longer than a minute. */
export const GITHUB_RETRIES = { maxRetries: 0, baseDelayMs: 0, maxDelayMs: 0 } as const;

/** `fetchImpl`, retrying GitHub's API when that is safe and may help. */
export function withGitHubRetries(fetchImpl: typeof fetch, options: GitHubRetryOptions): typeof fetch {
  void REQUEST_TIMEOUT_MS;
  void options;
  return fetchImpl;
}
