// The one way Greenwright talks to GitHub's REST API: fixed headers, a
// timeout, careful paths, and failures as results instead of exceptions.
import type { Result } from "./result.js";

/** A request to GitHub's REST API. */
export interface GitHubRequest {
  readonly method: "GET" | "POST";
  /** The API path, e.g. "/app"; it is checked before anything is sent. */
  readonly path: string;
  /** A JWT or token for the Authorization header; omitted for unauthenticated calls. */
  readonly token?: string;
  /** Sent as JSON when present. */
  readonly body?: unknown;
}

/** What came back: the HTTP status, and the body if it was JSON (otherwise undefined). */
export interface GitHubResponse {
  readonly status: number;
  readonly body: unknown;
}

/**
 * Sends one request to GitHub's REST API. Any HTTP answer is a successful
 * result, whatever its status: callers decide what each status means.
 *
 * Stub: sends nothing.
 */
export async function callGitHub(
  _fetchImpl: typeof fetch,
  _request: GitHubRequest,
): Promise<Result<GitHubResponse>> {
  return { ok: false, error: "not implemented yet" };
}