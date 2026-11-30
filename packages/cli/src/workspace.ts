// The workspace of a run (Section 8.3): a fresh, shallow clone of the
// repository's default branch, in a private folder of its own under
// ~/.greenwright/runs, next to an empty folder for its dependencies. The clone
// is made on the host, but nothing in it runs there: git is kept away from the
// user's own git configuration and hooks, follows no submodules and fetches no
// large files, and speaks only the protocols it is given (HTTPS). The token
// travels in git's environment, never in its arguments, where another user
// could read it; it can only read the repository.
import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { devNull } from "node:os";
import { join } from "node:path";
import { makePrivate } from "@greenwright/platform";
import type { RunProcess } from "@greenwright/sandbox";

/** What preparing a workspace needs. */
export interface WorkspaceDeps {
  readonly run: RunProcess;
  /** The user's home directory: workspaces live in ~/.greenwright/runs. */
  readonly home: string;
  /** Where to clone `repo` from; GitHub over HTTPS unless given (tests give a local repository). */
  readonly remoteUrl?: (repo: string) => string;
  /** The protocols git may use: HTTPS unless given (tests give "file"). */
  readonly protocols?: readonly string[];
  /** The random part of the folder's name; tests give a fixed one. */
  readonly randomId?: () => string;
}

/** The repository to clone, and a token that can read it. */
export interface WorkspaceRequest {
  /** "owner/name". */
  readonly repo: string;
  readonly number: number;
  /** An installation token with contents: read. */
  readonly token: string;
}

/** A prepared workspace. */
export interface Workspace {
  /** The run's own folder, which holds the two below. */
  readonly dir: string;
  /** The clone, mounted into sandboxes as /workspace. */
  readonly workspace: string;
  /** The installed dependencies, mounted into sandboxes; empty until the install. */
  readonly dependencies: string;
  /** The commit that was cloned: the baseline is the state of this commit. */
  readonly commit: string;
  /** Removes the whole folder. Safe to call more than once; never throws. */
  remove(): Promise<void>;
}

/** A clone of even a large repository's latest commit takes seconds; five minutes is plenty. */
const CLONE_TIMEOUT_MS = 300_000;

/**
 * Clones `request.repo` into a new workspace.
 *
 * Stub: clones nothing.
 */
export async function prepareWorkspace(_deps: WorkspaceDeps, _request: WorkspaceRequest): Promise<{ readonly ok: true; readonly value: Workspace } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not implemented yet" };
}