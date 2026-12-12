// Check runs (Section 7.1, ADR-0004): each reviewer's verdict, and the
// verifier's cycle report, as a completed check run on the pull request's
// head commit. Rulesets can require them with the Greenwright App as their
// only source, so nothing else can satisfy them.
import { z } from "zod";
import { callGitHub } from "./api.js";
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

/** GitHub takes at most 50 annotations per request; more go in further updates of the same run. */
const ANNOTATIONS_PER_REQUEST = 50;

const Created = z.object({ id: z.number().int().positive(), html_url: z.string() });

/**
 * Publishes `check` as a completed check run. The token needs
 * CHECK_PERMISSIONS. A newer run with the same name on the same commit is
 * the one GitHub shows and rulesets use, so publishing again (a retry, a
 * re-review) needs no clean-up. Never throws.
 */
export async function publishCheckRun(token: string, repo: RepoRef, check: CheckRunText, fetchImpl: typeof fetch = fetch): Promise<Result<{ readonly id: number; readonly url: string }>> {
  const root = `/repos/${repo.owner}/${repo.name}`;
  const output = (annotations: readonly CheckAnnotation[]) => ({
    title: check.title,
    summary: check.summary,
    annotations: annotations.map((annotation) => ({
      path: annotation.path,
      start_line: annotation.line,
      end_line: annotation.line,
      annotation_level: annotation.level,
      title: annotation.title,
      message: annotation.message,
    })),
  });
  const batches: (readonly CheckAnnotation[])[] = [];
  for (let start = 0; start < check.annotations.length || start === 0; start += ANNOTATIONS_PER_REQUEST) {
    batches.push(check.annotations.slice(start, start + ANNOTATIONS_PER_REQUEST));
  }

  const created = await callGitHub(fetchImpl, {
    method: "POST",
    path: `${root}/check-runs`,
    token,
    body: { name: check.name, head_sha: check.headSha, status: "completed", conclusion: check.conclusion, output: output(batches[0] ?? []) },
  });
  if (!created.ok) {
    return created;
  }
  const run = created.value.status === 201 ? Created.safeParse(created.value.body) : undefined;
  if (run === undefined || !run.success) {
    return { ok: false, error: `GitHub refused the check run ${check.name} (HTTP ${created.value.status})` };
  }
  for (const batch of batches.slice(1)) {
    const updated = await callGitHub(fetchImpl, { method: "PATCH", path: `${root}/check-runs/${run.data.id}`, token, body: { output: output(batch) } });
    if (!updated.ok) {
      return updated;
    }
    if (updated.value.status !== 200) {
      return { ok: false, error: `GitHub refused the annotations of the check run ${check.name} (HTTP ${updated.value.status})` };
    }
  }
  return { ok: true, value: { id: run.data.id, url: run.data.html_url } };
}

/** A blocking finding, as a reviewer's check run holds it. */
export interface PublishedFinding {
  readonly reviewer: string;
  readonly path: string;
  readonly line: number;
  readonly title: string;
  readonly detail: string;
}

export async function readReviewFindings(token: string, repo: RepoRef, headSha: string, appSlug: string, fetchImpl: typeof fetch = fetch): Promise<Result<readonly PublishedFinding[]>> {
  return { ok: false, error: "not implemented" };
}
