// Pushing a checked commit manifest (ADR-0002): the host turns it into a
// commit through GitHub's Git Data API (blobs, a tree on top of the parent's
// tree, a commit, then the branch), so no git ever runs on a tree an agent
// wrote. Every commit goes on the issue's own branch, greenwright/issue-<n>,
// which starts at the base commit frozen when the spec was approved.
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The permissions a push needs, and no more: the token can write code, not comments or pull requests. */
export const PUSH_PERMISSIONS = { contents: "write" } as const;

/** How many lines (added plus removed) a commit, and a whole run, may change. */
export interface LineLimits {
  readonly perCommit: number;
  readonly perRun: number;
}

export const DEFAULT_LINE_LIMITS: LineLimits = { perCommit: 0, perRun: 0 };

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
  return "";
}

export async function pushCommit(push: CommitPush, fetchImpl: typeof fetch = fetch): Promise<Result<PushedCommit>> {
  return { ok: false, error: "not implemented" };
}
