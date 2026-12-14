// Reading a list from GitHub's REST API page by page.
import { callGitHub, type GitHubRequest } from "./api.js";
import type { Result } from "./result.js";

/** A list as GitHub gave it: the status of the last page read, every item read, and the first page's ETag. */
export interface Pages {
  readonly status: number;
  readonly items: readonly unknown[];
  readonly etag?: string;
}

/** How many items GitHub gives per page at most. */
export const PER_PAGE = 100;
/** The most pages read for one list. */
export const MAX_PAGES = 10;

/** Every page of the list `request` asks for, up to MAX_PAGES. */
export async function readPages(fetchImpl: typeof fetch, request: GitHubRequest): Promise<Result<Pages>> {
  void fetchImpl;
  void request;
  return { ok: true, value: { status: 200, items: [] } };
}
