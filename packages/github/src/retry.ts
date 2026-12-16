// Retries for GitHub's REST API, as a wrapper around fetch: every call that
// goes through callGitHub (and so every GitHub call Greenwright makes) gets
// them once the command wraps its fetch, with nothing else changed.
//
// What is repeated, and why it is safe:
// - A request GitHub refused for its rate limit (429, or 403 with
//   retry-after or no requests left): GitHub never started it, so any
//   method is sent again, after the wait GitHub asks for.
// - A GET, HEAD, PUT or DELETE that failed on GitHub's side (500, 502,
//   503, 504), could not reach GitHub, or timed out: these do the same
//   however often they are sent.
// - A POST or PATCH that failed is never repeated: GitHub may have done it
//   already (a comment posted, a branch moved), and doing it twice is worse
//   than a failure the orchestrator retries with its own idempotency checks
//   (ADR-0007).
import { REQUEST_TIMEOUT_MS } from "./api.js";

/** What the retries need: a way to wait, and optionally the jitter, the clock and a note per retry. */
export interface GitHubRetryOptions {
  readonly sleep: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly now?: () => number;
  readonly onRetry?: (note: string) => void;
}

/** Four retries; the wait doubles from 1 s, and no single wait is longer than a minute. */
export const GITHUB_RETRIES = { maxRetries: 4, baseDelayMs: 1000, maxDelayMs: 60_000 } as const;

const API = "https://api.github.com/";
const REPEATABLE = new Set(["GET", "HEAD", "PUT", "DELETE"]);
const FAILED = new Set([500, 502, 503, 504]);

/** `fetchImpl`, retrying GitHub's API when that is safe and may help. */
export function withGitHubRetries(fetchImpl: typeof fetch, options: GitHubRetryOptions): typeof fetch {
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;

  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(API)) return fetchImpl(input, init);
    const method = (init?.method ?? "GET").toUpperCase();
    const repeatable = REPEATABLE.has(method);
    // The path only: a query never says more about what failed. The one
    // secret a path can hold, an App manifest's one-time code (greenwright
    // init), is left out.
    const what = `${method} ${new URL(url).pathname.replace(/^\/app-manifests\/[^/]+\//, "/app-manifests/…/")}`;

    for (let retry = 1; ; retry += 1) {
      // The first attempt keeps the caller's own time limit; every retry gets
      // a fresh one, since an attempt that timed out left its signal aborted.
      const attempt = retry === 1 ? init : { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) };
      const backOff = Math.round(GITHUB_RETRIES.baseDelayMs * 2 ** (retry - 1) * (0.5 + random() / 2));
      const last = retry > GITHUB_RETRIES.maxRetries;

      let response: Response;
      try {
        response = await fetchImpl(input, attempt);
      } catch (error) {
        // A network failure or a timeout; a request cancelled on purpose (AbortError) ends here.
        const transient = error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
        if (!repeatable || !transient || last) throw error;
        options.onRetry?.(`GitHub could not be reached for ${what}: trying again in ${backOff / 1000} s (retry ${retry} of ${GITHUB_RETRIES.maxRetries})`);
        await options.sleep(backOff);
        continue;
      }

      const delay = last ? undefined : waitFor(response, repeatable, backOff, now());
      if (delay === undefined) return response;
      options.onRetry?.(
        `GitHub answered HTTP ${response.status} to ${what}: trying again in ${delay / 1000} s (retry ${retry} of ${GITHUB_RETRIES.maxRetries})`,
      );
      // The failed answer is not needed; reading it to the end frees its connection.
      await response.arrayBuffer().catch(() => undefined);
      await options.sleep(delay);
    }
  };
}

/** How long to wait before sending the request again, or undefined to give this answer back. */
function waitFor(response: Response, repeatable: boolean, backOff: number, nowMs: number): number | undefined {
  const retryAfter = response.headers.get("retry-after");
  const remaining = response.headers.get("x-ratelimit-remaining");
  const rateLimited = response.status === 429 || (response.status === 403 && (retryAfter !== null || remaining === "0"));
  if (rateLimited) {
    let delay = backOff;
    if (retryAfter !== null && /^\d+$/.test(retryAfter.trim())) {
      delay = Number(retryAfter.trim()) * 1000;
    } else if (remaining === "0") {
      // The limit resets at a time in seconds; a second more, for clocks that differ.
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      if (Number.isFinite(reset)) delay = Math.max(0, reset * 1000 - nowMs) + 1000;
    }
    // A wait longer than a minute is not worth holding a run for: the answer goes back.
    return delay <= GITHUB_RETRIES.maxDelayMs ? delay : undefined;
  }
  return repeatable && FAILED.has(response.status) ? backOff : undefined;
}
