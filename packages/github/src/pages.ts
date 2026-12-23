// Reading a list from GitHub's REST API page by page. GitHub gives at most
// 100 items a page; a busy issue has more comments or events than that, and
// a busy repository more labelled issues. Reading only the first page would
// miss a /wright command, a label added later, or Greenwright's own status
// comment (and then post a second one).
import { callGitHub, type GitHubRequest } from "./api.js";
import type { Result } from "./result.js";

/** A list as GitHub gave it: the status of the last page read, every item read, and the first page's ETag. */
export interface Pages {
  readonly status: number;
  readonly items: readonly unknown[];
  readonly etag?: string;
  /** The body of a page GitHub refused, when it has one: it says why. */
  readonly refusal?: unknown;
}

/** How many items GitHub gives per page at most. */
export const PER_PAGE = 100;
/**
 * The most pages read for one list: 1,000 items. A longer list is refused
 * rather than read in part, since a part could miss what matters; a person
 * can then close or tidy the issue.
 */
export const MAX_PAGES = 10;

/**
 * Every page of the list `request` asks for, up to MAX_PAGES, by GitHub's
 * `page` parameter: a page that is not full is the last. The request's ETag
 * goes with the first page only; an unchanged (304) or refused first page
 * ends the reading, and its status is the answer. Never throws.
 */
export async function readPages(fetchImpl: typeof fetch, request: GitHubRequest): Promise<Result<Pages>> {
  const items: unknown[] = [];
  let etag: string | undefined;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const { ifNoneMatch, ...rest } = request;
    const response = await callGitHub(fetchImpl, {
      ...rest,
      // The first page is GitHub's default: asked for without a page number.
      query: { ...request.query, per_page: String(PER_PAGE), ...(page === 1 ? {} : { page: String(page) }) },
      ...(page === 1 && ifNoneMatch !== undefined ? { ifNoneMatch } : {}),
    });
    if (!response.ok) {
      return response;
    }
    if (page === 1) {
      etag = response.value.etag;
    }
    const done = (status: number): Result<Pages> => ({ ok: true, value: { status, items, ...(etag === undefined ? {} : { etag }) } });
    if (response.value.status !== 200) {
      const { status, body } = response.value;
      return {
        ok: true,
        value: { status, items, ...(etag === undefined ? {} : { etag }), ...(status >= 400 && isMessage(body) ? { refusal: body } : {}) },
      };
    }
    if (!Array.isArray(response.value.body)) {
      return { ok: false, error: `GitHub's answer at ${request.path} was not a list` };
    }
    items.push(...response.value.body);
    if (response.value.body.length < PER_PAGE) {
      return done(200);
    }
  }
  return { ok: false, error: `GitHub's list at ${request.path} has more than ${PER_PAGE * MAX_PAGES} items` };
}

/** Whether `body` is GitHub's usual answer to a request it refuses. */
const isMessage = (body: unknown): boolean => typeof body === "object" && body !== null && "message" in body;
