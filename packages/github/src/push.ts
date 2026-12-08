// Pushing a checked commit manifest (ADR-0002): the host turns it into a
// commit through GitHub's Git Data API (blobs, a tree on top of the parent's
// tree, a commit, then the branch), so no git ever runs on a tree an agent
// wrote. Every commit goes on the issue's own branch, greenwright/issue-<n>,
// which starts at the base commit frozen when the spec was approved.
import { z } from "zod";
import { callGitHub } from "./api.js";
import { findRunTrailer, withRunTrailer } from "./commit-trailer.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The permissions a push needs, and no more: the token can write code, not comments or pull requests. */
export const PUSH_PERMISSIONS = { contents: "write" } as const;

/** How many lines (added plus removed) a commit, and a whole run, may change. */
export interface LineLimits {
  readonly perCommit: number;
  readonly perRun: number;
}

/**
 * Limits for when the configuration sets none: a TDD cycle is small, and a
 * run that changes thousands of lines is not something a reviewer can check.
 */
export const DEFAULT_LINE_LIMITS: LineLimits = { perCommit: 400, perRun: 2000 };

/** One file of the commit, as a checked manifest has it (@greenwright/policy). */
export type PushFile =
  | { readonly path: string; readonly mode: "100644" | "100755"; readonly content: string }
  | { readonly path: string; readonly deleted: true };

/** A commit to push: where, on top of what, and what it changes. */
export interface CommitPush {
  /** An installation token with PUSH_PERMISSIONS. */
  readonly token: string;
  readonly repo: RepoRef;
  readonly issue: number;
  /** The run and step, for the commit's trailer (commit-trailer.ts). */
  readonly run: string;
  readonly step: string;
  /** The base commit frozen at approval: where the branch starts, and what the run's lines are counted against. */
  readonly base: string;
  /** The commit the branch should be at now: the base for the first commit, then the previous one. */
  readonly parent: string;
  /** The manifest, already read by parseManifest and passed by checkManifest. */
  readonly manifest: { readonly message: string; readonly files: readonly PushFile[] };
  readonly limits?: LineLimits;
}

/** The commit on the branch, and whether this call pushed it or found it pushed already. */
export interface PushedCommit {
  readonly sha: string;
  readonly branch: string;
  readonly created: boolean;
}

/** The issue's branch: the only one Greenwright ever pushes to. */
export function branchFor(issue: number): string {
  return `greenwright/issue-${issue}`;
}

/** A full commit id: SHA-1, or SHA-256 for repositories that use it. */
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const Sha = z.string().regex(SHA);
const Ref = z.object({ object: z.object({ sha: Sha }) });
const Commit = z.object({ sha: Sha, message: z.string(), tree: z.object({ sha: Sha }) });
const Created = z.object({ sha: Sha });
/** GitHub lists at most 300 files in a comparison: a full list may not be all of them. */
const COMPARE_FILE_CAP = 300;
const Comparison = z.object({ files: z.array(z.object({ changes: z.number().int().nonnegative() })).max(COMPARE_FILE_CAP) });

/**
 * Pushes one checked manifest as one commit on the issue's branch. The token
 * needs PUSH_PERMISSIONS. Never throws.
 *
 * The branch is never moved by force, and never written by name: it is
 * always greenwright/issue-<n>, so main (or any branch a person works on)
 * cannot be touched. The commit is created first and is unreachable until
 * the branch points at it; only then are its lines counted, and the branch
 * moves only if it and the whole run are within the limits.
 *
 * Safe to retry (ADR-0007): if the branch's head already carries this run
 * and step in its trailer, the commit was pushed before, and that commit is
 * the answer. A branch at any other commit than `parent` has moved, which
 * Greenwright never guesses its way around.
 */
export async function pushCommit(push: CommitPush, fetchImpl: typeof fetch = fetch): Promise<Result<PushedCommit>> {
  const { repo, token, issue } = push;
  if (!Number.isSafeInteger(issue) || issue <= 0 || !SHA.test(push.base) || !SHA.test(push.parent)) {
    return { ok: false, error: "a push needs an issue number and full commit ids for its base and parent" };
  }
  const branch = branchFor(issue);
  const limits = push.limits ?? DEFAULT_LINE_LIMITS;
  const message = withRunTrailer(push.manifest.message, { run: push.run, step: push.step });
  if (!message.ok) {
    return message;
  }
  const root = `/repos/${repo.owner}/${repo.name}`;
  const call = (method: "GET" | "POST" | "PATCH", path: string, body?: unknown) =>
    callGitHub(fetchImpl, { method, path: `${root}${path}`, token, ...(body === undefined ? {} : { body }) });

  // 1. Where the branch is: missing (the first commit), at the parent, or
  //    already at this very step's commit from an earlier attempt.
  const ref = await call("GET", `/git/ref/heads/${branch}`);
  if (!ref.ok) {
    return ref;
  }
  let head: string | undefined;
  if (ref.value.status === 200) {
    const found = Ref.safeParse(ref.value.body);
    if (!found.success) {
      return { ok: false, error: `GitHub's answer for the branch ${branch} did not name a commit` };
    }
    head = found.data.object.sha;
  } else if (ref.value.status !== 404) {
    return { ok: false, error: `GitHub answered the lookup of ${branch} with HTTP ${ref.value.status}` };
  }
  if (head === undefined && push.parent !== push.base) {
    return { ok: false, error: `the branch ${branch} is gone: it should be at ${push.parent}` };
  }

  // 2. The parent commit: its tree is what this commit's tree builds on. When
  //    the branch is ahead of it, the head is read too, for its trailer.
  if (head !== undefined && head !== push.parent) {
    const current = await readCommit(call, head);
    if (!current.ok) {
      return current;
    }
    const trailer = findRunTrailer(current.value.message);
    if (trailer?.run === push.run && trailer.step === push.step) {
      return { ok: true, value: { sha: head, branch, created: false } };
    }
    return { ok: false, error: `the branch ${branch} has moved: it is at ${head}, not at ${push.parent}` };
  }
  const parent = await readCommit(call, push.parent);
  if (!parent.ok) {
    return parent;
  }

  // 3. A blob per written file, then one tree on top of the parent's tree. A
  //    deleted file is an entry without a blob.
  const entries: { path: string; mode: string; type: "blob"; sha: string | null }[] = [];
  for (const file of push.manifest.files) {
    if ("deleted" in file) {
      entries.push({ path: file.path, mode: "100644", type: "blob", sha: null });
      continue;
    }
    const blob = await create(call, "/git/blobs", { content: file.content, encoding: "utf-8" }, `the blob for ${file.path}`);
    if (!blob.ok) {
      return blob;
    }
    entries.push({ path: file.path, mode: file.mode, type: "blob", sha: blob.value });
  }
  const tree = await create(call, "/git/trees", { base_tree: parent.value.tree.sha, tree: entries }, "the tree");
  if (!tree.ok) {
    return tree;
  }

  // 4. The commit. No author or committer is given: GitHub writes the App
  //    as both, and signs the commit, so it shows as verified.
  const commit = await create(call, "/git/commits", { message: message.value, tree: tree.value, parents: [push.parent] }, "the commit");
  if (!commit.ok) {
    return commit;
  }

  // 5. Its lines, against the parent and against the base, before anything
  //    can reach it.
  const commitLines = await countLines(call, push.parent, commit.value);
  if (!commitLines.ok) {
    return commitLines;
  }
  if (commitLines.value > limits.perCommit) {
    return { ok: false, error: `the commit changes ${commitLines.value} lines, more than the ${limits.perCommit} one commit may change` };
  }
  const runLines = push.parent === push.base ? commitLines : await countLines(call, push.base, commit.value);
  if (!runLines.ok) {
    return runLines;
  }
  if (runLines.value > limits.perRun) {
    return { ok: false, error: `the run would change ${runLines.value} lines, more than the ${limits.perRun} one run may change` };
  }

  // 6. The branch: created at the commit, or moved forward to it. "force:
  //    false" makes GitHub refuse if someone moved the branch meanwhile.
  const moved =
    head === undefined
      ? await call("POST", "/git/refs", { ref: `refs/heads/${branch}`, sha: commit.value })
      : await call("PATCH", `/git/refs/heads/${branch}`, { sha: commit.value, force: false });
  if (!moved.ok) {
    return moved;
  }
  const expected = head === undefined ? 201 : 200;
  if (moved.value.status !== expected) {
    return { ok: false, error: `GitHub refused to move the branch ${branch} to the new commit (HTTP ${moved.value.status}); it may have moved meanwhile` };
  }
  return { ok: true, value: { sha: commit.value, branch, created: true } };
}

type Call = (method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => ReturnType<typeof callGitHub>;

/** A commit's message and tree. */
async function readCommit(call: Call, sha: string): Promise<Result<z.infer<typeof Commit>>> {
  const response = await call("GET", `/git/commits/${sha}`);
  if (!response.ok) {
    return response;
  }
  const commit = response.value.status === 200 ? Commit.safeParse(response.value.body) : undefined;
  if (commit === undefined || !commit.success) {
    return { ok: false, error: `cannot read the commit ${sha} (HTTP ${response.value.status})` };
  }
  return { ok: true, value: commit.data };
}

/** Creates a Git object and returns its id. */
async function create(call: Call, path: string, body: unknown, what: string): Promise<Result<string>> {
  const response = await call("POST", path, body);
  if (!response.ok) {
    return response;
  }
  const created = response.value.status === 201 ? Created.safeParse(response.value.body) : undefined;
  if (created === undefined || !created.success) {
    return { ok: false, error: `GitHub refused to create ${what} (HTTP ${response.value.status})` };
  }
  return { ok: true, value: created.data.sha };
}

/**
 * The lines (added plus removed) between two commits, as GitHub counts them.
 * A comparison GitHub cuts short is refused, never taken as complete.
 */
async function countLines(call: Call, from: string, to: string): Promise<Result<number>> {
  const response = await call("GET", `/compare/${from}...${to}`);
  if (!response.ok) {
    return response;
  }
  const comparison = response.value.status === 200 ? Comparison.safeParse(response.value.body) : undefined;
  if (comparison === undefined || !comparison.success || comparison.data.files.length >= COMPARE_FILE_CAP) {
    return { ok: false, error: `cannot count the lines between ${from} and ${to} (HTTP ${response.value.status})` };
  }
  return { ok: true, value: comparison.data.files.reduce((sum, file) => sum + file.changes, 0) };
}
