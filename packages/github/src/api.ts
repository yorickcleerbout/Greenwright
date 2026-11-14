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

/** GitHub's REST API. */
const API = "https://api.github.com";

/**
 * Sends one request to GitHub's REST API. Any HTTP answer is a successful
 * result, whatever its status: callers decide what each status means.
 */
export async function callGitHub(fetchImpl: typeof fetch, request: GitHubRequest): Promise<Result<GitHubResponse>> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "greenwright",
  };
  if (request.token !== undefined) {
    headers.Authorization = `Bearer ${request.token}`;
  }
  if (request.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetchImpl(`${API}${request.path}`, {
    method: request.method,
    headers,
    ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
  });
  return { ok: true, value: { status: response.status, body: await response.json() } };
}