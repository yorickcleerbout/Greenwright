// Reading back the issue's branch (ADR-0007): what an earlier build of the
// same spec pushed, so a retry can carry on from there instead of building
// everything again. Read through the API only, as data: the commits' messages
// (for their run trailers) and which files they changed against the base,
// and those files' contents, which the host writes into a clone of the base
// as plain files (ADR-0002: no git runs on what an agent wrote).
import { z } from "zod";
import { callGitHub } from "./api.js";
import { branchFor } from "./push.js";
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The issue's branch as GitHub has it, compared with the base. */
export interface IssueBranch {
  readonly head: string;
  /** Whether the branch is the base with commits on top, and nothing else. */
  readonly ahead: boolean;
  /** Whether GitHub listed all of its commits and files (it stops at 250 commits and 300 files). */
  readonly complete: boolean;
  /** Its commits, oldest first. */
  readonly commits: readonly { readonly sha: string; readonly message: string }[];
  /** The files it changes against the base: written (or added), or removed. */
  readonly changed: readonly { readonly path: string; readonly removed: boolean }[];
  /** The same files as a diff, for a reviewer: what happened to each, with GitHub's patch when it gives one. */
  readonly diff: readonly { readonly path: string; readonly status: "added" | "modified" | "removed"; readonly patch?: string }[];
}

/** A file as a commit has it. */
export interface CommittedFile {
  readonly path: string;
  readonly mode: "100644" | "100755";
  readonly content: string;
}

const Sha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const Ref = z.object({ object: z.object({ sha: Sha }) });
/** The most commits and files GitHub lists in a comparison. */
const MAX_COMMITS = 250;
const MAX_FILES = 300;
const Comparison = z.object({
  status: z.string(),
  total_commits: z.number().int().nonnegative(),
  commits: z.array(z.object({ sha: Sha, commit: z.object({ message: z.string() }) })),
  files: z.array(z.object({ filename: z.string(), status: z.string(), previous_filename: z.string().optional(), patch: z.string().optional() })).default([]),
});
const Commit = z.object({ tree: z.object({ sha: Sha }) });
const Tree = z.object({ truncated: z.boolean(), tree: z.array(z.object({ path: z.string(), mode: z.string(), type: z.string(), sha: Sha })) });
const Blob = z.object({ encoding: z.literal("base64"), content: z.string() });

/**
 * The issue's branch, greenwright/issue-<n>, compared with `base`, or
 * undefined when there is none. The token needs contents: read. Never throws.
 */
export async function readIssueBranch(
  token: string,
  repo: RepoRef,
  issue: number,
  base: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Result<IssueBranch | undefined>> {
  const root = `/repos/${repo.owner}/${repo.name}`;
  const branch = branchFor(issue);
  const ref = await callGitHub(fetchImpl, { method: "GET", path: `${root}/git/ref/heads/${branch}`, token });
  if (!ref.ok) {
    return ref;
  }
  if (ref.value.status === 404) {
    return { ok: true, value: undefined };
  }
  const found = ref.value.status === 200 ? Ref.safeParse(ref.value.body) : undefined;
  if (found === undefined || !found.success) {
    return { ok: false, error: `GitHub answered the lookup of ${branch} with HTTP ${ref.value.status}` };
  }
  const head = found.data.object.sha;

  const compared = await callGitHub(fetchImpl, { method: "GET", path: `${root}/compare/${base}...${head}`, token });
  if (!compared.ok) {
    return compared;
  }
  const comparison = compared.value.status === 200 ? Comparison.safeParse(compared.value.body) : undefined;
  if (comparison === undefined || !comparison.success) {
    return { ok: false, error: `cannot compare ${branch} with the base ${base.slice(0, 7)} (HTTP ${compared.value.status})` };
  }
  const { status, total_commits, commits, files } = comparison.data;
  // A renamed file is the old path removed and the new path written.
  const changed = files.flatMap((file) => [
    ...(file.status === "renamed" && file.previous_filename !== undefined ? [{ path: file.previous_filename, removed: true }] : []),
    { path: file.filename, removed: file.status === "removed" },
  ]);
  // The same as a diff: a rename is the old file removed and the new one added.
  const diff = files.flatMap((file) => {
    const patch = file.patch === undefined ? {} : { patch: file.patch };
    if (file.status === "renamed") {
      return [
        ...(file.previous_filename === undefined ? [] : [{ path: file.previous_filename, status: "removed" as const }]),
        { path: file.filename, status: "added" as const, ...patch },
      ];
    }
    const status = file.status === "added" ? ("added" as const) : file.status === "removed" ? ("removed" as const) : ("modified" as const);
    return [{ path: file.filename, status, ...patch }];
  });
  return {
    ok: true,
    value: {
      head,
      ahead: status === "ahead",
      complete: total_commits === commits.length && commits.length < MAX_COMMITS && files.length < MAX_FILES,
      commits: commits.map((commit) => ({ sha: commit.sha, message: commit.commit.message })),
      changed,
      diff,
    },
  };
}

/**
 * The files `paths` as the commit `commit` has them: plain files only (no
 * links, no submodules), as UTF-8 text, the way a commit manifest holds
 * them. The token needs contents: read. Never throws.
 */
export async function readFilesAt(
  token: string,
  repo: RepoRef,
  commit: string,
  paths: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<Result<readonly CommittedFile[]>> {
  const root = `/repos/${repo.owner}/${repo.name}`;
  const short = commit.slice(0, 7);
  const read = await callGitHub(fetchImpl, { method: "GET", path: `${root}/git/commits/${commit}`, token });
  if (!read.ok) {
    return read;
  }
  const parsed = read.value.status === 200 ? Commit.safeParse(read.value.body) : undefined;
  if (parsed === undefined || !parsed.success) {
    return { ok: false, error: `cannot read the commit ${short} (HTTP ${read.value.status})` };
  }
  const listed = await callGitHub(fetchImpl, { method: "GET", path: `${root}/git/trees/${parsed.data.tree.sha}`, token, query: { recursive: "1" } });
  if (!listed.ok) {
    return listed;
  }
  const tree = listed.value.status === 200 ? Tree.safeParse(listed.value.body) : undefined;
  if (tree === undefined || !tree.success || tree.data.truncated) {
    return { ok: false, error: `cannot list the files at ${short} (HTTP ${listed.value.status})` };
  }
  const entries = new Map(tree.data.tree.map((entry) => [entry.path, entry]));

  const files: CommittedFile[] = [];
  for (const path of paths) {
    const entry = entries.get(path);
    if (entry === undefined || entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) {
      return { ok: false, error: `${path} is not a plain file at ${short}` };
    }
    const fetched = await callGitHub(fetchImpl, { method: "GET", path: `${root}/git/blobs/${entry.sha}`, token });
    if (!fetched.ok) {
      return fetched;
    }
    const blob = fetched.value.status === 200 ? Blob.safeParse(fetched.value.body) : undefined;
    if (blob === undefined || !blob.success) {
      return { ok: false, error: `cannot read ${path} at ${short} (HTTP ${fetched.value.status})` };
    }
    let content: string;
    try {
      // Fatal: text that is not UTF-8 is refused, never turned into replacement characters.
      content = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(blob.data.content, "base64"));
    } catch {
      return { ok: false, error: `${path} at ${short} is not UTF-8 text` };
    }
    files.push({ path, mode: entry.mode, content });
  }
  return { ok: true, value: files };
}
