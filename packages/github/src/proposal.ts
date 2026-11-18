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

/**
 * Proposes `proposal.content` as a new file in a pull request. The token
 * needs contents: write and pull_requests: write.
 *
 * Stub: proposes nothing.
 */
export async function proposeFile(
  _token: string,
  _repo: RepoRef,
  _proposal: FileProposal,
  _fetchImpl: typeof fetch = fetch,
): Promise<Result<ProposedPull>> {
  return { ok: false, error: "not implemented yet" };
}