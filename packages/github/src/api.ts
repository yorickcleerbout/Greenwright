// The one way Greenwright talks to GitHub's REST API: fixed headers, a
// timeout, careful paths, and failures as results instead of exceptions.
import type { Result } from "./result.js";

/** A request to GitHub's REST API. */
export interface GitHubRequest {
  readonly method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  /** The API path, e.g. "/app"; it is checked before anything is sent. */
  readonly path: string;
  /** A JWT or token for the Authorization header; omitted for unauthenticated calls. */
  readonly token?: string;
  /** Sent as JSON when present. */
  readonly body?: unknown;
  /** Query parameters, encoded by URLSearchParams so that no value can break out of its parameter. */
  readonly query?: Readonly<Record<string, string>>;
  /** An ETag from an earlier answer: GitHub answers 304 Not Modified if nothing changed since. */
  readonly ifNoneMatch?: string;
}

/** What came back: the HTTP status, and the body if it was JSON (otherwise undefined). */
export interface GitHubResponse {
  readonly status: number;
  readonly body: unknown;
  /** The answer's ETag, if GitHub sent one: pass it as ifNoneMatch next time. */
  readonly etag?: string;
}

/** GitHub's REST API. */
const API = "https://api.github.com";

/** How long to wait for GitHub before giving up. */
export const REQUEST_TIMEOUT_MS = 30_000;

/**
 * An API path: "/" followed by path segments of safe characters. No "//",
 * no "." or ".." segments, no "?", "#", "%" or spaces: nothing that could
 * change which endpoint is called. A colon is allowed inside a segment, as
 * in a label's name (wright:build): in a path it is an ordinary character.
 * Paths are built from checked parts, and this is the last check before
 * they become a URL.
 */
const API_PATH = /^(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9._:-]+)+$/;

/**
 * Sends one request to GitHub's REST API. Any HTTP answer is a successful
 * result, whatever its status: callers decide what each status means.
 * Never throws, and never puts the token in an error message.
 */
export async function callGitHub(fetchImpl: typeof fetch, request: GitHubRequest): Promise<Result<GitHubResponse>> {
  if (!API_PATH.test(request.path)) {
    return { ok: false, error: `refusing to call GitHub with the path "${request.path}"` };
  }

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

  if (request.ifNoneMatch !== undefined) {
    headers["If-None-Match"] = request.ifNoneMatch;
  }

  // The path was checked above; the query is added by URLSearchParams, which
  // encodes every character that could start a new parameter ("&", "=", "#").
  const url = new URL(`${API}${request.path}`);
  for (const [name, value] of Object.entries(request.query ?? {})) {
    url.searchParams.set(name, value);
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: request.method,
      headers,
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, error: `could not reach GitHub: ${error instanceof Error ? error.message : String(error)}` };
  }

  // Error pages (a 502 from a proxy, say) are often HTML, not JSON. That is
  // not a failure of the call: the status still says what happened.
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const etag = response.headers.get("etag");
  return { ok: true, value: { status: response.status, body, ...(etag === null ? {} : { etag }) } };
}
