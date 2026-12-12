// Check runs (Section 7.1, ADR-0004): each reviewer's verdict, and the
// verifier's cycle report, as a completed check run on the pull request's
// head commit. Rulesets can require them with the Greenwright App as their
// only source, so nothing else can satisfy them.
import type { RepoRef } from "./repo.js";
import type { Result } from "./result.js";

/** The permission publishing a check run needs, and no more. */
export const CHECK_PERMISSIONS = { checks: "write" } as const;

/** One annotation: a place in a file, and what is said there. */
export interface CheckAnnotation {
  readonly path: string;
  readonly line: number;
  readonly level: "failure" | "warning" | "notice";
  readonly title: string;
  readonly message: string;
}

/** A completed check run. */
export interface CheckRunText {
  readonly name: string;
  readonly headSha: string;
  readonly conclusion: "success" | "failure" | "neutral";
  readonly title: string;
  /** Markdown. */
  readonly summary: string;
  readonly annotations: readonly CheckAnnotation[];
}

export async function publishCheckRun(token: string, repo: RepoRef, check: CheckRunText, fetchImpl: typeof fetch = fetch): Promise<Result<{ readonly id: number; readonly url: string }>> {
  return { ok: false, error: "not implemented" };
}
