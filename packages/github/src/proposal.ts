// Proposing a file as a pull request: a new branch from the base, one commit
// that adds the file, and a pull request for a maintainer to review. Nothing
// is ever pushed to the base branch itself.
import { z } from "zod";
import { callGitHub } from "./api.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** What to propose, and how to describe it. */
export interface FileProposal {
  /** The file to add, such as ".greenwright/config.yml". */
  readonly path: string;
  readonly content: string;
  /** The new branch the commit goes on; it must not exist yet. */
  readonly branch: string;
  /** The branch the pull request targets, normally the default branch. */
  readonly base: string;
  readonly commitMessage: string;
  readonly title: string;
  readonly body: string;
}

/** The pull request, and whether this call opened it or found it open already. */
export interface ProposedPull {
  readonly number: number;
  readonly url: string;
  readonly created: boolean;
}

const Pull = z.object({ number: z.number().int().positive(), html_url: z.url() });
const Ref = z.object({ object: z.object({ sha: z.string().regex(/^[0-9a-f]{40,64}$/) }) });

/**
 * Proposes `proposal.content` as a new file in a pull request. The token
 * needs contents: write and pull_requests: write. Safe to call again: an open
 * pull request from the same branch is found and returned, never duplicated.
 * Never throws.
 */
export async function proposeFile(
  token: string,
  repo: RepoRef,
  proposal: FileProposal,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<ProposedPull>> {
  const base = `/repos/${repo.owner}/${repo.name}`;
  const call = (method: "GET" | "POST" | "PUT", path: string, extra: { body?: unknown; query?: Record<string, string> } = {}) =>
    callGitHub(fetchImpl, { method, path: `${base}${path}`, token, ...extra });

  // 1. Proposed before? Then that pull request is the answer.
  const open = await call("GET", "/pulls", { query: { head: `${repo.owner}:${proposal.branch}`, state: "open" } });
  if (!open.ok) {
    return open;
  }
  const existing = open.value.status === 200 ? z.array(Pull).safeParse(open.value.body) : undefined;
  if (existing === undefined || !existing.success) {
    return { ok: false, error: `GitHub answered the pull request lookup with HTTP ${open.value.status}` };
  }
  const [found] = existing.data;
  if (found !== undefined) {
    return { ok: true, value: { number: found.number, url: found.html_url, created: false } };
  }

  // 2. Where the base branch is now.
  const baseRef = await call("GET", `/git/ref/heads/${proposal.base}`);
  if (!baseRef.ok) {
    return baseRef;
  }
  const baseSha = baseRef.value.status === 200 ? Ref.safeParse(baseRef.value.body) : undefined;
  if (baseSha === undefined || !baseSha.success) {
    return { ok: false, error: `cannot find the branch ${proposal.base} (HTTP ${baseRef.value.status})` };
  }

  // 3. A new branch from there. If the branch exists already, it is someone's
  //    work (or an abandoned attempt): never overwrite it.
  const branch = await call("POST", "/git/refs", { body: { ref: `refs/heads/${proposal.branch}`, sha: baseSha.data.object.sha } });
  if (!branch.ok) {
    return branch;
  }
  if (branch.value.status === 422) {
    return { ok: false, error: `the branch ${proposal.branch} already exists without an open pull request; delete it and try again` };
  }
  if (branch.value.status !== 201) {
    return { ok: false, error: `GitHub refused to create the branch ${proposal.branch} (HTTP ${branch.value.status})` };
  }

  // 4. One commit, adding the file on the new branch.
  const file = await call("PUT", `/contents/${proposal.path}`, {
    body: { message: proposal.commitMessage, content: Buffer.from(proposal.content, "utf8").toString("base64"), branch: proposal.branch },
  });
  if (!file.ok) {
    return file;
  }
  if (file.value.status !== 201) {
    return { ok: false, error: `GitHub refused to add ${proposal.path} (HTTP ${file.value.status})` };
  }

  // 5. The pull request.
  const pull = await call("POST", "/pulls", {
    body: { title: proposal.title, head: proposal.branch, base: proposal.base, body: proposal.body },
  });
  if (!pull.ok) {
    return pull;
  }
  const opened = pull.value.status === 201 ? Pull.safeParse(pull.value.body) : undefined;
  if (opened === undefined || !opened.success) {
    return { ok: false, error: `GitHub refused to open the pull request (HTTP ${pull.value.status})` };
  }
  return { ok: true, value: { number: opened.data.number, url: opened.data.html_url, created: true } };
}