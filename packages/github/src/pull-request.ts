// The issue's pull request (Section 7): one per issue, from its own branch,
// greenwright/issue-<n>, to the default branch. Its body ends with a marker
// (ADR-0007), and an open pull request from the branch is updated rather
// than a second one opened. Before a build starts over, the branch an
// earlier build left is deleted: only that branch, which Greenwright alone
// writes.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { HTML_COMMENT, renderMarker } from "./marker.js";
import { branchFor } from "./push.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/**
 * The permissions opening the pull request needs: writing pull requests, and
 * reading the contents, without which GitHub cannot read the issue's branch
 * and refuses with "not all refs are readable". Nothing more: the token
 * cannot push.
 */
export const PULL_REQUEST_PERMISSIONS = { pull_requests: "write", contents: "read" } as const;

/** What the pull request says, and who wrote it. */
export interface PullRequestText {
  readonly issue: number;
  /** The run, for the marker. */
  readonly run: string;
  /** The branch it merges into: the default branch. */
  readonly base: string;
  readonly title: string;
  /** Markdown, without HTML comments: the marker is added after it. */
  readonly body: string;
}

/** The pull request, and whether this call opened it or updated one already open. */
export interface IssuePull {
  readonly number: number;
  readonly url: string;
  readonly created: boolean;
}

const Pull = z.object({ number: z.number().int().positive(), html_url: z.url() });

const BranchHead = z.object({ object: z.object({ sha: z.string() }) });

/** What GitHub's list says of a pull request that may be over. */
const EndedPull = z.object({
  number: z.number().int().positive(),
  state: z.enum(["open", "closed"]),
  merged_at: z.iso.datetime().nullable(),
  closed_at: z.iso.datetime().nullable(),
});

/**
 * Opens the pull request from the issue's branch to `text.base`, or updates
 * the title and body of the one already open from it. The token needs
 * pull_requests: write. Never throws.
 */
export async function openPullRequest(token: string, repo: RepoRef, text: PullRequestText, fetchImpl: typeof fetch = fetch): Promise<Result<IssuePull>> {
  if (HTML_COMMENT.test(text.body)) {
    return { ok: false, error: "a pull request Greenwright writes may not contain HTML comments" };
  }
  const marker = renderMarker({ run: text.run, issue: text.issue, step: "pr" });
  if (!marker.ok) {
    return marker;
  }
  const head = branchFor(text.issue);
  const body = `${text.body}\n\n${marker.value}`;
  const root = `/repos/${repo.owner}/${repo.name}`;

  const found = await openPullFrom(token, repo, text.issue, fetchImpl);
  if (!found.ok) {
    return found;
  }
  const existing = found.value;

  const written =
    existing === undefined
      ? await callGitHub(fetchImpl, { method: "POST", path: `${root}/pulls`, token, body: { title: text.title, head, base: text.base, body } })
      : await callGitHub(fetchImpl, { method: "PATCH", path: `${root}/pulls/${existing.number}`, token, body: { title: text.title, body } });
  if (!written.ok) {
    return written;
  }
  const expected = existing === undefined ? 201 : 200;
  const pull = written.value.status === expected ? Pull.safeParse(written.value.body) : undefined;
  if (pull === undefined || !pull.success) {
    const said = githubSays(written.value.body);
    return {
      ok: false,
      error: `GitHub refused to ${existing === undefined ? "open" : "update"} the pull request (HTTP ${written.value.status}${said === undefined ? "" : `: ${said}`})`,
    };
  }
  return { ok: true, value: { number: pull.data.number, url: pull.data.html_url, created: existing === undefined } };
}

/**
 * Deletes the issue's branch, greenwright/issue-<n>, which an earlier build
 * may have left; the name is built here, so no other branch can be named. A
 * branch that is not there is fine. The token needs contents: write. GitHub
 * closes a pull request whose branch is deleted. Never throws.
 */
export async function deleteIssueBranch(
  token: string,
  repo: RepoRef,
  issue: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly deleted: boolean }>> {
  const branch = branchFor(issue);
  const response = await callGitHub(fetchImpl, { method: "DELETE", path: `/repos/${repo.owner}/${repo.name}/git/refs/heads/${branch}`, token });
  if (!response.ok) {
    return response;
  }
  if (response.value.status === 204) {
    return { ok: true, value: { deleted: true } };
  }
  // GitHub answers 422 ("Reference does not exist") for a branch that is not there.
  if (response.value.status === 422 || response.value.status === 404) {
    return { ok: true, value: { deleted: false } };
  }
  return { ok: false, error: `GitHub refused to delete the branch ${branch} (HTTP ${response.value.status})` };
}

/**
 * Deletes the issue's branch after its pull request was merged, if it is
 * still at `headSha`, the commit that was merged: what someone pushed since
 * is nowhere else. A branch that is gone already is fine: a repository can
 * have GitHub delete them. The token needs contents: write. Never throws.
 */
export async function deleteMergedBranch(
  token: string,
  repo: RepoRef,
  issue: number,
  headSha: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly deleted: boolean }>> {
  const branch = branchFor(issue);
  const ref = await callGitHub(fetchImpl, { method: "GET", path: `/repos/${repo.owner}/${repo.name}/git/ref/heads/${branch}`, token });
  if (!ref.ok) {
    return ref;
  }
  if (ref.value.status === 404) {
    return { ok: true, value: { deleted: false } };
  }
  const found = ref.value.status === 200 ? BranchHead.safeParse(ref.value.body) : undefined;
  if (found === undefined || !found.success) {
    return { ok: false, error: `GitHub answered the lookup of ${branch} with HTTP ${ref.value.status}` };
  }
  if (found.data.object.sha !== headSha) {
    return { ok: false, error: `someone pushed to ${branch} after it was merged, so it was left there` };
  }
  return deleteIssueBranch(token, repo, issue, fetchImpl);
}

const GitHubError = z.object({
  message: z.string().optional(),
  errors: z.array(z.object({ message: z.string().optional(), field: z.string().optional(), code: z.string().optional() })).optional(),
});

/**
 * What GitHub says is wrong with a refused request ("Validation Failed: No
 * commits between main and greenwright/issue-12"), on one line, without
 * control characters, cut to 300 characters: it goes to the terminal and the
 * status comment, where it tells a maintainer what to fix.
 */
export function githubSays(body: unknown): string | undefined {
  const parsed = GitHubError.safeParse(body);
  if (!parsed.success) {
    return undefined;
  }
  const plain = (text: string) =>
    text
      .replace(/\u001B\[[0-9;?]*[ -/]*[@-~]/g, "")
      .replace(/[\u0000-\u001F\u007F]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const details = (parsed.data.errors ?? [])
    .map((error) =>
      error.message !== undefined
        ? plain(error.message)
        : error.field !== undefined && error.code !== undefined
          ? `${plain(error.field)} is ${plain(error.code)}`
          : "",
    )
    .filter((detail) => detail !== "");
  const message = plain(parsed.data.message ?? "");
  const text = [message, details.join("; ")].filter((part) => part !== "").join(": ");
  return text === "" ? undefined : text.slice(0, 300);
}

/**
 * The open pull request from the issue's branch, or undefined. The token
 * needs pull_requests: read. Never throws.
 */
export async function findIssuePull(
  token: string,
  repo: RepoRef,
  issue: number,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<{ readonly number: number; readonly url: string } | undefined>> {
  const found = await openPullFrom(token, repo, issue, fetchImpl);
  return found.ok ? { ok: true, value: found.value === undefined ? undefined : { number: found.value.number, url: found.value.html_url } } : found;
}

/** How the issue's pull request stands: still open, merged, or closed without merging. */
export interface PullOutcome {
  readonly number: number;
  readonly outcome: "open" | "merged" | "closed";
  /** When it was merged or closed, by GitHub's clock, in milliseconds since 1970; absent while it is open. */
  readonly endedAtMs?: number;
}

/**
 * How the pull request from the issue's branch stands, or undefined when
 * there never was one. An open one counts before any other; otherwise the
 * newest does, since a build that starts over leaves its old pull request
 * closed. The token needs pull_requests: read. Never throws.
 */
export async function readPullOutcome(token: string, repo: RepoRef, issue: number, fetchImpl: typeof fetch = fetch): Promise<Result<PullOutcome | undefined>> {
  const listed = await pullsFrom(token, repo, issue, { state: "all", sort: "created", direction: "desc" }, z.array(EndedPull), fetchImpl);
  if (!listed.ok) {
    return listed;
  }
  const pull = listed.value.find((one) => one.state === "open") ?? listed.value[0];
  if (pull === undefined) {
    return { ok: true, value: undefined };
  }
  // GitHub calls a merged pull request closed too: merged_at tells the two apart.
  const outcome = pull.state === "open" ? "open" : pull.merged_at === null ? "closed" : "merged";
  const endedAt = outcome === "open" ? null : (pull.merged_at ?? pull.closed_at);
  return { ok: true, value: { number: pull.number, outcome, ...(endedAt === null ? {} : { endedAtMs: Date.parse(endedAt) }) } };
}

/** The open pull request from the issue's branch, as GitHub lists it. */
async function openPullFrom(token: string, repo: RepoRef, issue: number, fetchImpl: typeof fetch): Promise<Result<z.infer<typeof Pull> | undefined>> {
  const open = await pullsFrom(token, repo, issue, { state: "open" }, z.array(Pull), fetchImpl);
  return open.ok ? { ok: true, value: open.value[0] } : open;
}

/** The pull requests from the issue's branch that match `query`, read as `schema`. */
async function pullsFrom<T>(
  token: string,
  repo: RepoRef,
  issue: number,
  query: Readonly<Record<string, string>>,
  schema: z.ZodType<T>,
  fetchImpl: typeof fetch,
): Promise<Result<T>> {
  const answer = await callGitHub(fetchImpl, {
    method: "GET",
    path: `/repos/${repo.owner}/${repo.name}/pulls`,
    token,
    query: { head: `${repo.owner}:${branchFor(issue)}`, ...query },
  });
  if (!answer.ok) {
    return answer;
  }
  const found = answer.value.status === 200 ? schema.safeParse(answer.value.body) : undefined;
  if (found === undefined || !found.success) {
    return { ok: false, error: `GitHub answered the pull request lookup with HTTP ${answer.value.status}` };
  }
  return { ok: true, value: found.data };
}
